#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
python3 ./build-styleguide.py .
python3 ./build-styleguide.py . --check
echo "已重建并校验 styleguide.html（不自动打开浏览器）。"
