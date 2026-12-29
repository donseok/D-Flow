#!/usr/bin/env python3
"""에이전트 오피스 인물 사진 한 장에서 화면이 쓰는 자료를 만든다.

  python scripts/portraits/build-live.py <원본 사진> <이름> [--out public/agent-portraits] [--check]

<이름> 은 `p06-blocked` 꼴(인물-자세). 만드는 것:
  <out>/<이름>.webp            340x310 사진(평면도·상태 레인)
  <out>/live/<이름>.webp       680x620 사진(입체 보기)
  <out>/live/<이름>-map.webp   680x930 지도 — 위 680x620 오려낼 범위, 아래 왼쪽 340x310 거리값, 아래 오른쪽 340x310 사람
  <out>/live/<이름>-bg.webp    340x310 사람과 앞 물건을 지운 배경
그리고 표준 출력으로 src/components/agents/portraitLive.ts 의 LIVE_PORTRAITS 에 넣을 한 줄.

--check 는 파일을 쓰지 않고, 이미 있는 <이름> 의 자료·좌표와 얼마나 다른지만 잰다(스크립트를 고친 뒤의 회귀 확인).

2026-12-23~24 에 만든 자료의 원래 스크립트는 리포에 남지 않았다. 이 파일은 그 자료 86벌을 분석해 2026-12-30 에 다시 만든 것이고,
상수(머리 타원·눈 폭·손 타원·거리값 넓히기)는 그 86벌에 맞춘 값이다. 기존 자료를 이 스크립트로 다시 뽑으면 조금씩 달라지므로
새 사진에만 쓴다.

원본 사진은 이미지 생성 도구로 만든다(2026-12-30 의 두 장은 Codex CLI `codex exec -i <인물 기준 사진> -i <자세 참고 사진>`):
기준은 그 인물의 live/<인물>-work.webp, 자세 참고는 같은 자세의 다른 인물(live/p08-blocked.webp 등)을 붙이고
"같은 사람·머리·옷·배경·구도·빛을 그대로 두고 자세만 참고 사진처럼 바꾼다, 680:620 비율" 로 시킨다. 나온 PNG 를 줄이지 말고 그대로 넘긴다.

준비(한 번, 리포 밖에 둔다): python3 -m venv ~/.cache/dflow-portraits/venv &&
  ~/.cache/dflow-portraits/venv/bin/pip install -r scripts/portraits/requirements.txt
모델은 처음 돌릴 때 내려받는다(약 1.1GB — PORTRAIT_MODEL_DIR, 기본 ~/.cache/dflow-portraits).
"""
import argparse
import json
import os
import re
import sys
import urllib.request

LIVE_TS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'components', 'agents', 'portraitLive.ts')
MODEL_DIR = os.environ.get('PORTRAIT_MODEL_DIR') or os.path.expanduser('~/.cache/dflow-portraits')
os.makedirs(MODEL_DIR, exist_ok=True)
os.environ.setdefault('U2NET_HOME', MODEL_DIR)  # rembg 가 모델을 두는 곳 — import 전에 정한다

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

W, H = 680, 620          # 입체 보기 사진
SW, SH = 340, 310        # 평면 사진·거리값·사람·배경
CPU = ['CPUExecutionProvider']  # CoreML 은 큰 모델을 올리다 멈춘다(Apple Silicon 에서 확인)
LANDMARK_URL = 'https://storage.googleapis.com/mediapipe-models/%s/%s/float16/1/%s.task'
# 손이 잡히지 않은 사진의 기본 자리(키보드 위 두 손)
DEFAULT_HANDS = [[0.62, 0.96, 0.09, 0.05], [0.82, 0.94, 0.08, 0.05]]
# 얼굴 랜드마크의 가로세로 범위 [1, x0, x1, y0, y1] → 머리 타원·목. 기존 86벌에 최소제곱으로 맞춘 값이다.
HEAD_FIT = {
    'cx': [0.002, 1.308, -0.324, -0.252, 0.433],
    'cy': [-0.080, -0.030, 0.062, 0.464, 0.554],
    'rx': [0.034, -0.896, 0.862, -0.290, 0.155],
    'ny': [0.040, -0.570, 0.582, 0.288, 0.649],
}
EYE_HALF = (0.1155, 0.0935)  # 눈 반폭 ÷ 머리 반지름 — 왼쪽 눈, 오른쪽 눈(사진 기준)
EYES = (dict(o=33, i=133, u=159, l=145), dict(o=263, i=362, u=386, l=374))  # 눈꼬리·눈머리·윗꺼풀·아랫꺼풀


def r4(v):
    return round(float(v), 4)


def load_source(path):
    """원본을 680:620 비율로 가운데에서 잘라 680x620 으로 줄인다."""
    im = Image.open(path).convert('RGB')
    w, h = im.size
    if w / h > W / H:
        nw = round(h * W / H)
        im = im.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    else:
        nh = round(w * H / W)
        im = im.crop((0, (h - nh) // 2, w, (h - nh) // 2 + nh))
    return im.resize((W, H), Image.LANCZOS)


def depth_raw(rgb):
    """거리값(가까울수록 큼) 340x310, 0~255."""
    import onnxruntime as ort
    from huggingface_hub import hf_hub_download
    path = hf_hub_download('onnx-community/depth-anything-v2-small', 'onnx/model.onnx', cache_dir=MODEL_DIR)
    sess = ort.InferenceSession(path, providers=CPU)
    x = cv2.resize(rgb, (518, 518), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255
    x = ((x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]).transpose(2, 0, 1)[None].astype(np.float32)
    y = sess.run(None, {sess.get_inputs()[0].name: x})[0][0]
    y = cv2.resize(y, (SW, SH), interpolation=cv2.INTER_AREA)
    return (y - y.min()) / max(float(y.max() - y.min()), 1e-6) * 255


def person_mask(im):
    """사람(머리카락 포함) 680x620, 0~255."""
    from rembg import new_session, remove
    return np.asarray(remove(im, session=new_session('birefnet-portrait', providers=CPU), only_mask=True)).astype(np.float32)


def landmark_model(group, name):
    path = os.path.join(MODEL_DIR, name + '.task')
    if not os.path.exists(path):
        urllib.request.urlretrieve(LANDMARK_URL % (group, name, name), path)
    return path


def landmarks(rgb):
    import mediapipe as mp
    from mediapipe.tasks import python as mpt
    from mediapipe.tasks.python import vision
    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb))
    face = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=mpt.BaseOptions(model_asset_path=landmark_model('face_landmarker', 'face_landmarker')),
        num_faces=1, min_face_detection_confidence=0.3)).detect(image)
    hand = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
        base_options=mpt.BaseOptions(model_asset_path=landmark_model('hand_landmarker', 'hand_landmarker')),
        num_hands=2, min_hand_detection_confidence=0.2, min_hand_presence_confidence=0.2)).detect(image)
    f = np.array([[p.x, p.y] for p in face.face_landmarks[0]]) if face.face_landmarks else None
    return f, [np.array([[p.x, p.y] for p in h]) for h in hand.hand_landmarks]


def fill_hole(img, hole):
    """구멍을 주변 색으로 부드럽게 메운다 — 줄여 가며 아는 색을 평균 내고, 다시 키우며 모르는 자리에만 채운다."""
    weight = (~hole).astype(np.float32)
    levels = [(img.astype(np.float32) * weight[..., None], weight)]
    while min(levels[-1][1].shape) > 2:
        c, w = levels[-1]
        size = (max(1, c.shape[1] // 2), max(1, c.shape[0] // 2))
        levels.append((cv2.resize(c, size, interpolation=cv2.INTER_AREA), cv2.resize(w, size, interpolation=cv2.INTER_AREA)))
    c, w = levels[-1]
    cur = c / np.maximum(w, 1e-6)[..., None]
    for c, w in reversed(levels[:-1]):
        up = cv2.resize(cur, (c.shape[1], c.shape[0]), interpolation=cv2.INTER_LINEAR)
        known = np.clip(w, 0, 1)[..., None]
        cur = c / np.maximum(w, 1e-6)[..., None] * known + up * (1 - known)
    return cur


def build_maps(im):
    rgb = np.asarray(im)
    raw = depth_raw(rgb)
    person = person_mask(im)
    person_s = cv2.resize(person, (SW, SH), interpolation=cv2.INTER_AREA)
    inside = raw[person_s > 127]
    if inside.size == 0:
        raise SystemExit('사람을 찾지 못했습니다 — 사진을 확인하세요')
    # 사람보다 앞이거나 비슷한 거리의 물건(의자·책상·모니터)도 함께 오린다. 넓히기 전 거리값으로 잰다.
    near = (raw > 0.8 * float(np.median(inside))).astype(np.float32) * 255
    near = cv2.GaussianBlur(cv2.resize(near, (W, H), interpolation=cv2.INTER_CUBIC), (0, 0), 2)
    near = np.clip((near - 127.5) * 4 + 127.5, 0, 255)  # 넓게 흐려 올린 가장자리를 다시 세운다
    alpha = np.maximum(person, near)
    # 거리값은 가장자리를 넓혀 둔다 — 오려낸 윤곽의 끝이 배경 깊이로 떨어져 번지지 않게
    depth = cv2.dilate(raw.astype(np.float32), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    depth = cv2.GaussianBlur(depth, (0, 0), 1.5)
    depth = (depth - depth.min()) / max(float(depth.max() - depth.min()), 1e-6) * 255
    who = cv2.GaussianBlur((person_s > 127).astype(np.float32) * 255, (0, 0), 3.5)
    canvas = np.zeros((H + SH, W), np.float32)
    canvas[:H] = alpha
    canvas[H:, :SW] = depth
    canvas[H:, SW:] = who
    # 배경: 오려낸 자리를 주변 색으로 메우고 경계를 흐린다 — 시점이 움직일 때만 가장자리가 잠깐 보인다
    small = cv2.resize(rgb, (SW, SH), interpolation=cv2.INTER_AREA)
    hole = cv2.resize(alpha, (SW, SH), interpolation=cv2.INTER_AREA) > 8
    hole = cv2.dilate(hole.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))).astype(bool)
    filled = fill_hole(small, hole)
    mix = cv2.GaussianBlur(hole.astype(np.float32), (0, 0), 2)[..., None]
    bg = (filled * (1 - mix) + cv2.GaussianBlur(filled, (0, 0), 4) * mix).round().astype(np.uint8)
    return np.clip(canvas, 0, 255).round().astype(np.uint8), bg, depth


def ellipse_of(pts, raised):
    """손 랜드마크 범위 → 타원. 든 손은 세로로 길고 키보드 위 손은 납작해 비율이 다르다(기존 자료에 맞춘 값)."""
    x, y = np.clip(pts[:, 0], 0, 1), np.clip(pts[:, 1], 0, 1)
    kx, ky = (0.705, 0.607) if raised else (0.654, 0.783)
    return [(x.min() + x.max()) / 2, (y.min() + y.max()) / 2, kx * (x.max() - x.min()), ky * (y.max() - y.min())]


def build_spec(name, rgb, depth):
    face, hands = landmarks(rgb)
    if face is None:
        raise SystemExit('얼굴을 찾지 못했습니다 — 사진을 확인하세요')
    x, y = face[:, 0], face[:, 1]
    row = np.array([1, x.min(), x.max(), y.min(), y.max()])
    cx, cy, rx, ny = (float(row @ np.array(HEAD_FIT[k])) for k in ('cx', 'cy', 'rx', 'ny'))
    spec = {'head': [r4(cx), r4(cy), r4(rx), r4(1.2 * rx)], 'neck': [r4(cx - 0.15 * rx), r4(ny)]}
    waving = name.endswith('-blocked')
    hands.sort(key=lambda h: h[:, 1].mean() if waving else h[:, 0].mean())  # 질문 대기 사진은 든 손(위쪽)이 먼저, 나머지는 왼쪽부터
    ells = [(ellipse_of(h, waving and i == 0), h) for i, h in enumerate(hands)]
    if waving and not ells:
        raise SystemExit('든 손을 찾지 못했습니다 — 손목 좌표 없이는 팔이 일그러집니다')
    spec['hands'] = [[r4(v) for v in e] for e, _ in ells] or DEFAULT_HANDS
    if not name.endswith('-stale'):  # 엎드린 사진은 눈을 깜박이지 않는다
        eyes = sorted(EYES, key=lambda d: face[d['o'], 0] + face[d['i'], 0])
        spec['eyes'] = [[r4((face[d['o'], 0] + face[d['i'], 0]) / 2), r4(half * rx), r4(face[d['u'], 1] - 0.003), r4(face[d['l'], 1])]
                        for d, half in zip(eyes, EYE_HALF)]
    if waving:
        (hx, hy, _, hry), pts = ells[0]
        spec['wrist'] = [r4(pts[0, 0] + 0.011), r4(hy + 0.83 * hry)]
        spec['handZ'] = r4(depth[min(SH - 1, int(hy * SH)), min(SW - 1, int(hx * SW))] / 255)
    return spec


def ts_line(name, spec):
    def arr(v):
        return '[' + ', '.join(arr(i) if isinstance(i, list) else repr(i) for i in v) + ']'
    parts = [f"{k}: {arr(v) if isinstance(v, list) else repr(v)}" for k, v in spec.items()]
    return f"  '{name}': {{ {', '.join(parts)} }},"


def committed_spec(name):
    """portraitLive.ts 에 이미 적힌 좌표(없으면 None). 한 줄에 한 사진이라는 그 파일의 꼴에 기댄다."""
    for line in open(LIVE_TS, encoding='utf-8'):
        if line.strip().startswith(f"'{name}':"):
            body = line[line.index('{'):line.rindex('}') + 1]
            return json.loads(re.sub(r'(\w+):', r'"\1":', body))
    return None


def check(name, out, im, canvas, bg, spec):
    """이미 있는 자료와의 차이를 잰다."""
    old = np.asarray(Image.open(os.path.join(out, 'live', name + '-map.webp')).convert('L')).astype(np.float32)
    new = canvas.astype(np.float32)

    def iou(a, b):
        a, b = a > 127, b > 127
        return float((a & b).sum() / max((a | b).sum(), 1))
    report = {
        'alpha_iou': round(iou(old[:H], new[:H]), 4),
        'person_iou': round(iou(old[H:, SW:], new[H:, SW:]), 4),
        'depth_mae': round(float(np.abs(old[H:, :SW] - new[H:, :SW]).mean()), 2),
        'depth_corr': round(float(np.corrcoef(old[H:, :SW].ravel(), new[H:, :SW].ravel())[0, 1]), 4),
        'bg_mae': round(float(np.abs(np.asarray(Image.open(os.path.join(out, 'live', name + '-bg.webp')).convert('RGB')).astype(np.float32) - bg).mean()), 2),
    }
    was = committed_spec(name)
    if was is None:
        report['coords'] = 'portraitLive.ts 에 이 이름이 없어 좌표는 대조하지 않았습니다'
    else:
        for k in ('head', 'neck', 'wrist', 'eyes'):
            if k in was and k in spec:
                report[k + '_maxerr'] = round(float(np.abs(np.array(was[k]) - np.array(spec[k])).max()), 4)
        if len(was['hands']) == len(spec['hands']):
            report['hands_maxerr'] = round(float(np.abs(np.array(was['hands']) - np.array(spec['hands'])).max()), 4)
        else:
            report['hands_count'] = [len(was['hands']), len(spec['hands'])]
        if 'handZ' in was and 'handZ' in spec:
            report['handZ_err'] = round(abs(was['handZ'] - spec['handZ']), 4)
    print(json.dumps({name: report}, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('source')
    ap.add_argument('name')
    ap.add_argument('--out', default='public/agent-portraits')
    ap.add_argument('--check', action='store_true')
    a = ap.parse_args()
    im = load_source(a.source)
    canvas, bg, depth = build_maps(im)
    spec = build_spec(a.name, np.asarray(im), depth)
    if a.check:
        check(a.name, a.out, im, canvas, bg, spec)
        return
    os.makedirs(os.path.join(a.out, 'live'), exist_ok=True)
    im.resize((SW, SH), Image.LANCZOS).save(os.path.join(a.out, a.name + '.webp'), 'WEBP', quality=85, method=6)
    im.save(os.path.join(a.out, 'live', a.name + '.webp'), 'WEBP', quality=85, method=6)
    Image.fromarray(canvas).convert('RGB').save(os.path.join(a.out, 'live', a.name + '-map.webp'), 'WEBP', quality=85, method=6)
    Image.fromarray(bg).save(os.path.join(a.out, 'live', a.name + '-bg.webp'), 'WEBP', quality=75, method=6)
    print(ts_line(a.name, spec))
    print(f'{a.name}: 파일 4개를 {a.out} 에 썼습니다', file=sys.stderr)


if __name__ == '__main__':
    main()
