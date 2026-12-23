# -*- coding: utf-8 -*-
"""VoxCPM2 로컬 음성 서버 (프라이밍 롱폼 · v1.0.97)

앱(core/voxcpm-service.js)이 필요할 때 켜고, GPU 를 비울 때는 이 프로세스가 통째로 끝난다.
  - 실행: <env>\\Scripts\\python.exe -s voxcpm_server.py --port 23770 --log <파일>
  - 127.0.0.1 전용(다른 PC 에서 못 쓴다). 표준 라이브러리 http.server 만 쓴다.
  - 음질 설정은 시험에서 정한 값 고정: 걸음 10 · cfg 2.0 · 「녹음+글」(prompt_wav + prompt_text + reference_wav).
  - 가속은 KV 캐시 1024칸 고정 + torch.compile 뿐(소리는 그대로).
  - 🔴 컴파일된 모델은 불러온 그 스레드에서만 부른다 → 작업 스레드 하나가 불러오기·합성을 도맡고 요청은 줄을 선다.
  - 모델을 내릴 때 프로세스를 끝내는 까닭: torch.compile 의 CUDA 그래프는 한 프로세스 안에서 VRAM 을 깨끗이 돌려주지 않는다.

길:
  GET  /health    {ok, app, state, phase, sec, queued, busy, idleSec, vramMb, error}   state = loading | ready | closing | error
  POST /tts       {text, refWav, refText, seed} → 48kHz 16bit 모노 WAV (머리 X-Steps · X-Gen-Sec)
                  413 {error:'too-long'} = 한 번에 못 읽는 길이(앱이 나눠 보낸다) · 503 = 준비 중·닫는 중
  POST /release   하던 문장까지만 하고 프로세스를 끝낸다(VRAM 전부 반환)
"""
import argparse
import glob
import hashlib
import io
import json
import logging
import os
import queue
import sys
import tempfile
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# 라이브러리를 읽기 전에 정해야 하는 값들
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TORCHINDUCTOR_USE_STATIC_CUDA_LAUNCHER", "0")   # 윈도우 long 32비트 오류 회피(필수)

KV_MAX = 1024          # 고정 칸(글 + 참조음성 + 만들 소리). 늘리면 느려지고 VRAM 을 더 쓴다
STEPS = 10             # ⛔ 음질 설정 — 속도를 위해 낮추지 않는다
CFG = 2.0
BADCASE_RATIO = 6.0    # 라이브러리 기본값(글자 조각당 소리 조각이 이보다 많으면 헛도는 것으로 본다)
STEPS_PER_TOKEN = 1.5  # 필요한 소리 칸 어림(359문장 실측 최대 0.9칸/조각 · 한 칸 0.16초) — 넘칠 것 같으면 413
APP = "priming-voxcpm"

log = logging.getLogger("voxcpm")
S = {"state": "loading", "phase": "켜는 중", "error": "", "t0": time.time(), "last": time.time(), "busy": False, "ready_at": 0.0}
JOBS = queue.Queue()
CLOSING = threading.Event()


class TooLong(Exception):
    pass


class Runaway(Exception):
    pass


def model_dir():
    root = os.environ.get("VOXCPM_MODEL_DIR") or os.path.expanduser(r"~\.cache\huggingface\hub\models--openbmb--VoxCPM2\snapshots\*")
    for d in sorted(glob.glob(root)):
        if os.path.exists(os.path.join(d, "model.safetensors")):
            return d
    raise RuntimeError("VoxCPM2 모델 파일을 찾지 못했습니다")


_REF = {}


def trimmed_ref(path):
    """참조음성 앞뒤 무음을 자른 사본(시험의 ref_wav 와 같은 규칙: 최대의 3% 넘는 첫·끝 소리 ± 80ms)."""
    import numpy as np
    import soundfile as sf
    st = os.stat(path)
    key = hashlib.sha1(f"{os.path.abspath(path)}|{st.st_mtime_ns}|{st.st_size}".encode("utf-8")).hexdigest()[:16]
    hit = _REF.get(key)
    if hit and os.path.exists(hit):
        return hit
    w, sr = sf.read(path, dtype="float32", always_2d=True)
    w = w.mean(1)
    if not len(w) or float(np.abs(w).max()) < 1e-4:
        raise ValueError("참조음성에 소리가 없습니다")
    i = np.where(np.abs(w) > 0.03 * np.abs(w).max())[0]
    k = int(sr * 0.08)
    d = os.path.join(tempfile.gettempdir(), "priming-voxcpm-ref")
    os.makedirs(d, exist_ok=True)
    out = os.path.join(d, key + ".wav")
    sf.write(out, w[max(0, i[0] - k): i[-1] + k], sr)
    _REF[key] = out
    return out


class Engine:
    """모델 하나 — 반드시 작업 스레드에서만 만들고 부른다."""

    def __init__(self, warm=""):
        S["phase"] = "라이브러리 읽는 중"
        import torch
        from voxcpm import VoxCPM
        self.torch = torch
        if not torch.cuda.is_available():
            raise RuntimeError("이 PC 에서는 CUDA 그래픽카드를 쓸 수 없습니다")
        S["phase"] = "모델 올리는 중"
        m = VoxCPM(model_dir(), enable_denoiser=False, optimize=False)
        t = m.tts_model
        for lm in (t.base_lm, t.residual_lm):
            lm.setup_cache(1, KV_MAX, t.device, next(lm.parameters()).dtype)
        t.optimize()
        self.m, self.t, self.sr = m, t, int(t.sample_rate)
        self.step_samples = int(t.patch_size * t._decode_chunk_size)   # 소리 한 칸의 표본 수
        for i in range(3):   # 컴파일은 처음 몇 번 부를 때 일어난다
            if CLOSING.is_set():
                return
            S["phase"] = f"가속 준비 중 {i + 1}/3"
            # 쓸 목소리로 미리 읽어 둔다 — 참조음성을 넣는 길은 따로 컴파일돼, 안 하면 첫 문장이 30초쯤 걸린다(실측)
            kw = {}
            if warm and i < 2:
                try:
                    txt = os.path.splitext(warm)[0] + ".txt"
                    ref = trimmed_ref(warm)
                    kw = {"prompt_wav_path": ref, "reference_wav_path": ref, "prompt_text": open(txt, encoding="utf-8-sig").read().strip()}
                except Exception as e:   # noqa: BLE001 — 예열일 뿐
                    log.info("예열 목소리를 못 씀: %s", e)
            m.generate(text="그날 아침, 사람들은 가게 문을 열었습니다." if i else "워밍업 문장입니다.", cfg_value=CFG, inference_timesteps=STEPS, max_len=200, **kw)
        torch.cuda.synchronize()

    def tokens(self, text):
        return len(self.t.text_tokenizer(text))

    def tts(self, text, ref_wav, ref_text, seed):
        import soundfile as sf
        torch = self.torch
        ref = trimmed_ref(ref_wav)
        ref_steps = int(sf.info(ref).duration * self.sr / self.step_samples) + 2
        n = self.tokens(text)
        prefix = self.tokens(ref_text + text) + 1 + ref_steps * 2 + 4   # 참조음성은 두 번(목소리 + 이어 읽기) 들어간다
        room = KV_MAX - prefix - 2
        if room < n * STEPS_PER_TOKEN + 10:
            raise TooLong(f"글 {n}조각 · 남은 칸 {room}")
        cap = min(int(n * BADCASE_RATIO + 10), room)
        torch.manual_seed(seed)
        torch.cuda.manual_seed_all(seed)
        t0 = time.time()
        # max_len = 남은 칸 → 고정 칸을 넘겨 터지지 않는다. 한도까지 간 것은 아래에서 「끝없이 이어진 소리」로 거른다.
        w = self.m.generate(text=text, prompt_wav_path=ref, prompt_text=ref_text, reference_wav_path=ref,
                            cfg_value=CFG, inference_timesteps=STEPS, max_len=room)
        torch.cuda.synchronize()
        steps = int(round(len(w) / self.step_samples))
        if steps >= cap - 1:
            raise Runaway(f"소리가 끝나지 않았습니다({steps}칸)")
        return w, steps, time.time() - t0


def wav_bytes(w, sr):
    import numpy as np
    pcm = (np.clip(np.asarray(w, dtype="float32"), -1.0, 1.0) * 32767.0).round().astype("<i2").tobytes()
    b = io.BytesIO()
    with wave.open(b, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes(pcm)
    return b.getvalue()


def worker(idle_sec, warm=""):
    try:
        t0 = time.time()
        eng = Engine(warm)
        if CLOSING.is_set():
            return
        S.update(state="ready", phase="준비됨", ready_at=time.time(), last=time.time())
        log.info("준비됨 %.1f초 · VRAM 예약 %.2fGB", time.time() - t0, eng.torch.cuda.memory_reserved() / 2**30)
    except Exception as e:   # noqa: BLE001 — 까닭을 앱에 그대로 알린다
        log.exception("불러오기 실패")
        S.update(state="error", phase="실패", error=f"{type(e).__name__}: {e}"[:400])
        time.sleep(20)       # 앱이 까닭을 읽을 시간
        CLOSING.set()
        return
    while not CLOSING.is_set():
        try:
            job = JOBS.get(timeout=1.0)
        except queue.Empty:
            if time.time() - S["last"] > idle_sec:
                log.info("%d초 동안 쓰지 않아 끝냅니다(VRAM 반환)", idle_sec)
                CLOSING.set()
            continue
        if job["gone"].is_set():
            continue
        S["busy"] = True
        try:
            w, steps, sec = eng.tts(job["text"], job["ref"], job["ref_text"], job["seed"])
            job["out"] = (200, wav_bytes(w, eng.sr), {"X-Steps": str(steps), "X-Gen-Sec": f"{sec:.2f}"})
            d = len(w) / eng.sr
            log.info("합성 %.2f초 음성 · %.2f초 걸림(%.2f) · %d칸 · 시드 %d · %d자", d, sec, sec / max(d, .01), steps, job["seed"], len(job["text"]))
        except TooLong as e:
            job["out"] = (413, {"error": "too-long", "detail": str(e)}, {})
        except Runaway as e:
            job["out"] = (422, {"error": "runaway", "detail": str(e)}, {})
        except (ValueError, FileNotFoundError) as e:
            job["out"] = (400, {"error": str(e)[:300]}, {})
        except Exception as e:   # noqa: BLE001
            log.exception("합성 실패")
            oom = "out of memory" in str(e).lower()
            job["out"] = (500, {"error": ("그래픽 메모리가 모자랍니다" if oom else f"{type(e).__name__}: {e}")[:300], "oom": oom}, {})
            if oom:
                CLOSING.set()   # 조각난 메모리로 버티지 않는다 — 앱이 자리를 비운 뒤 다시 켠다
        finally:
            S["busy"] = False
            S["last"] = time.time()
            job["done"].set()


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _send(self, code, body, head=None):
        js = not isinstance(body, (bytes, bytearray))
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if js else body
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8" if js else "audio/wav")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        for k, v in (head or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)
        self.close_connection = True

    def _ok_host(self):
        # 웹페이지가 이 주소를 부르는 길을 막는다(앱은 Origin 을 보내지 않는다)
        h = str(self.headers.get("Host") or "").split(":")[0]
        return h in ("127.0.0.1", "localhost") and not self.headers.get("Origin")

    def do_GET(self):
        if not self._ok_host():
            return self._send(403, {"error": "forbidden"})
        if self.path != "/health":
            return self._send(404, {"error": "not-found"})
        now = time.time()
        self._send(200, {"ok": True, "app": APP, "pid": os.getpid(), "state": "closing" if CLOSING.is_set() else S["state"], "phase": S["phase"],
                         "sec": round((S["ready_at"] or now) - S["t0"], 1), "queued": JOBS.qsize(), "busy": bool(S["busy"]),
                         "idleSec": round(now - S["last"], 1), "error": S["error"]})

    def do_POST(self):
        if not self._ok_host():
            return self._send(403, {"error": "forbidden"})
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(min(n, 1 << 20)) if n else b""
        if self.path == "/release":
            CLOSING.set()
            return self._send(200, {"released": True, "wasBusy": bool(S["busy"])})
        if self.path != "/tts":
            return self._send(404, {"error": "not-found"})
        if CLOSING.is_set() or S["state"] != "ready":
            return self._send(503, {"error": "not-ready", "state": S["state"], "phase": S["phase"]})
        try:
            p = json.loads(raw.decode("utf-8"))
            text, ref, ref_text = str(p.get("text") or "").strip(), str(p.get("refWav") or ""), str(p.get("refText") or "").strip()
            seed = int(p.get("seed") if p.get("seed") is not None else 1) % (2**32)
        except Exception:   # noqa: BLE001
            return self._send(400, {"error": "요청을 읽지 못했습니다"})
        if not text:
            return self._send(400, {"error": "읽을 글이 없습니다"})
        if not os.path.isfile(ref):
            return self._send(400, {"error": "참조음성 파일이 없습니다"})
        if not ref_text:
            return self._send(400, {"error": "참조음성의 글(.txt)이 없습니다"})
        S["last"] = time.time()
        job = {"text": text, "ref": ref, "ref_text": ref_text, "seed": seed, "done": threading.Event(), "gone": threading.Event(), "out": None}
        JOBS.put(job)
        while not job["done"].wait(1.0):
            if CLOSING.is_set() and not S["busy"]:   # 줄 서 있던 요청 — 닫는 중이라 하지 않는다
                job["gone"].set()
                return self._send(503, {"error": "closing"})
        code, body, head = job["out"]
        try:
            self._send(code, body, head)
        except OSError:
            pass   # 앱이 먼저 끊었다


class Server(ThreadingHTTPServer):
    allow_reuse_address = False   # 🔴 윈도우는 True 면 같은 포트에 서버 두 개가 뜬다
    daemon_threads = True


def watch_parent(pid):
    """앱이 꺼지면(강제 종료 포함) 이 서버도 끝낸다 — 그래픽 메모리를 쥔 채 남지 않게."""
    import ctypes
    k = ctypes.windll.kernel32
    k.OpenProcess.restype = ctypes.c_void_p
    h = k.OpenProcess(0x00100000, False, pid)   # SYNCHRONIZE
    if h:
        k.WaitForSingleObject(ctypes.c_void_p(h), 0xFFFFFFFF)
    log.info("앱이 꺼져서 끝냅니다")
    CLOSING.set()


def main():
    a = argparse.ArgumentParser()
    a.add_argument("--port", type=int, default=23770)
    a.add_argument("--log", default="")
    a.add_argument("--idle", type=int, default=180)
    a.add_argument("--parent", type=int, default=0, help="이 프로세스가 끝나면 같이 끝난다")
    a.add_argument("--warm", default="", help="예열에 쓸 참조음성 wav(같은 이름 .txt 필요)")
    a = a.parse_args()
    if a.log:   # 앱이 stdout 을 버린다 → 파일로
        os.makedirs(os.path.dirname(a.log), exist_ok=True)
        if os.path.exists(a.log) and os.path.getsize(a.log) > 2_000_000:
            os.replace(a.log, a.log + ".1")
        sys.stdout = sys.stderr = open(a.log, "a", encoding="utf-8", buffering=1)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", stream=sys.stderr)
    try:
        srv = Server(("127.0.0.1", a.port), H)
    except OSError as e:
        log.info("포트 %d 를 이미 쓰는 중 — 끝냅니다(%s)", a.port, e)
        return 3
    log.info("시작 · 포트 %d · pid %d", a.port, os.getpid())
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    if a.parent and os.name == "nt":
        threading.Thread(target=watch_parent, args=(a.parent,), daemon=True).start()
    w = threading.Thread(target=worker, args=(a.idle, a.warm), daemon=True)
    w.start()
    while not CLOSING.wait(0.5):
        pass
    for _ in range(1200):      # 하던 문장은 끝까지(최대 2분)
        if not S["busy"]:
            break
        time.sleep(0.1)
    time.sleep(0.3)            # 마지막 답이 나갈 틈
    log.info("끝")
    logging.shutdown()
    os._exit(0)                # CUDA 정리를 기다리지 않고 바로 — VRAM 은 윈도우가 돌려받는다


if __name__ == "__main__":
    sys.exit(main())
