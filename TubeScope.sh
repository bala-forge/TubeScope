#!/bin/sh
# Start from the project folder even when opened from a file manager.
set -eu
cd "$(dirname "$0")"
if [ ! -x venv/bin/python ]; then
    printf '%s\n' 'Set up the Python environment using README.md first.' >&2
    exit 1
fi
exec venv/bin/python yt_dashboard.py
