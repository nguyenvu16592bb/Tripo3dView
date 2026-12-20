#!/bin/sh
# Mở TRIPO 3D Studio: http://127.0.0.1:8787
# Tuỳ chọn: export BLENDER_PATH=/duong/dan/blender ; export TRIPO_API_KEY=... ; export MESHY_API_KEY=... ; export HUNYUAN_URL=http://127.0.0.1:8081
cd "$(dirname "$0")" && python3 backend/server.py "$@"
