#!/usr/bin/env python3
"""Tải MediaPipe Pose về vendor/mediapipe để mocap chạy offline (cần Internet 1 lần)."""
import os, urllib.request
V = "0.10.14"; D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "vendor", "mediapipe")
FILES = {
    "vision_bundle.mjs": f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{V}/vision_bundle.mjs",
    "wasm/vision_wasm_internal.js": f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{V}/wasm/vision_wasm_internal.js",
    "wasm/vision_wasm_internal.wasm": f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{V}/wasm/vision_wasm_internal.wasm",
    "wasm/vision_wasm_nosimd_internal.js": f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{V}/wasm/vision_wasm_nosimd_internal.js",
    "wasm/vision_wasm_nosimd_internal.wasm": f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{V}/wasm/vision_wasm_nosimd_internal.wasm",
    "pose_landmarker_full.task": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
    "hand_landmarker.task": "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task",
    "face_landmarker.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
}
for rel, url in FILES.items():
    p = os.path.join(D, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
    print("tải", url); urllib.request.urlretrieve(url, p); print("  ->", p, os.path.getsize(p), "bytes")
print("Xong. Mở lại studio, mocap sẽ dùng bản local.")
