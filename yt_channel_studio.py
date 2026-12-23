import os
import re
import json
import threading
import tkinter as tk
from tkinter import ttk, filedialog, messagebox
import yt_dlp
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

APP_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CLIENT_SECRETS = os.path.join(APP_DIR, "client_secret.json")
DEFAULT_TOKEN_PATH = os.path.join(APP_DIR, "token.json")
SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
]

VIDEO_EXTS = (".mp4", ".mkv", ".webm", ".mov", ".avi", ".flv")
THUMB_EXTS = (".jpg", ".jpeg", ".png", ".webp")


def format_metadata_txt(info_dict: dict, output_path: str):
    """Creates a clean, readable metadata.txt file inside the video's folder."""
    title = info_dict.get("title", "N/A")
    video_id = info_dict.get("id", "N/A")
    url = info_dict.get("webpage_url", "N/A")
    upload_date = info_dict.get("upload_date", "N/A")
    if upload_date and len(upload_date) == 8:
        upload_date = f"{upload_date[:4]}-{upload_date[4:6]}-{upload_date[6:]}"

    uploader = info_dict.get("uploader", "N/A")
    duration = info_dict.get("duration_string", "N/A")
    view_count = info_dict.get("view_count", "N/A")
    like_count = info_dict.get("like_count", "N/A")
    tags = info_dict.get("tags") or []
    categories = info_dict.get("categories") or []
    description = info_dict.get("description", "")

    content = f"""TITLE: {title}
VIDEO ID: {video_id}
URL: {url}
UPLOADER: {uploader}
UPLOAD DATE: {upload_date}
DURATION: {duration}
VIEWS: {view_count}
LIKES: {like_count}
CATEGORIES: {', '.join(categories) if categories else 'None'}
TAGS: {', '.join(tags) if tags else 'None'}

================ DESCRIPTION ================
{description}
"""
    txt_file = os.path.join(output_path, "metadata.txt")
    with open(txt_file, "w", encoding="utf-8") as f:
        f.write(content)


def load_folder_metadata(folder_path: str) -> dict:
    """Loads video file, title, description, tags, and thumbnail from a single video folder."""
    data = {
        "video_file": "",
        "thumbnail_file": "",
        "title": os.path.basename(folder_path),
        "description": "",
        "tags": "",
    }
    if not os.path.isdir(folder_path):
        return data

    files = sorted(os.listdir(folder_path))

    video_candidates = [f for f in files if f.lower().endswith(VIDEO_EXTS)]
    if video_candidates:
        video_candidates.sort(key=lambda fn: os.path.getsize(os.path.join(folder_path, fn)), reverse=True)
        data["video_file"] = os.path.join(folder_path, video_candidates[0])
        data["title"] = os.path.splitext(video_candidates[0])[0]

    for f in files:
        if f.lower().endswith(THUMB_EXTS):
            data["thumbnail_file"] = os.path.join(folder_path, f)
            break

    meta_txt = os.path.join(folder_path, "metadata.txt")
    if os.path.isfile(meta_txt):
        with open(meta_txt, "r", encoding="utf-8", errors="replace") as f:
            raw = f.read()

        title_match = re.search(r"^TITLE:\s*(.+)$", raw, re.MULTILINE)
        if title_match and title_match.group(1).strip() != "N/A":
            data["title"] = title_match.group(1).strip()

        tags_match = re.search(r"^TAGS:\s*(.+)$", raw, re.MULTILINE)
        if tags_match and tags_match.group(1).strip().lower() not in ("none", "n/a", ""):
            data["tags"] = tags_match.group(1).strip()

        desc_split = re.split(r"=+\s*DESCRIPTION\s*=+\s*\n?", raw, maxsplit=1)
        if len(desc_split) == 2:
            data["description"] = desc_split[1].strip()

    json_files = [f for f in files if f.endswith(".info.json")]
    if json_files:
        try:
            with open(os.path.join(folder_path, json_files[0]), "r", encoding="utf-8") as jf:
                info = json.load(jf)
            if info.get("title"):
                data["title"] = info["title"]
            if info.get("description") and not data["description"]:
                data["description"] = info["description"]
            if info.get("tags") and not data["tags"]:
                data["tags"] = ", ".join(info["tags"])
        except Exception:
            pass

    return data


def get_youtube_service(client_secrets_path: str, token_path: str, log_fn=None):
    """Authenticates via OAuth 2.0 and returns a YouTube Data API v3 client."""
    creds = None
    if os.path.exists(token_path):
        creds = Credentials.from_authorized_user_file(token_path, SCOPES)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            if log_fn:
                log_fn("[AUTH] Refreshing saved OAuth token...")
            creds.refresh(Request())
        else:
            if not os.path.exists(client_secrets_path):
                raise FileNotFoundError(
                    f"Missing OAuth client file: {client_secrets_path}\n"
                    "Download a Desktop app OAuth JSON from Google Cloud Console and save it there."
                )
            if log_fn:
                log_fn("[AUTH] Opening browser for Google account authorization...")
            flow = InstalledAppFlow.from_client_secrets_file(client_secrets_path, SCOPES)
            creds = flow.run_local_server(port=0)

        with open(token_path, "w", encoding="utf-8") as token_file:
            token_file.write(creds.to_json())

    return build("youtube", "v3", credentials=creds)


class YouTubeStudioApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("YouTube Channel Studio — Downloader & Uploader")
        self.root.geometry("820x740")
        self.root.minsize(760, 680)

        self.is_busy = False
        self.setup_theme()
        self.build_ui()

    def setup_theme(self):
        self.colors = {
            "bg": "#0f172a",
            "panel": "#1e293b",
            "card": "#162032",
            "border": "#334155",
            "text": "#f8fafc",
            "muted": "#94a3b8",
            "accent": "#ef4444",
            "accent_hover": "#dc2626",
            "secondary": "#2563eb",
            "secondary_hover": "#1d4ed8",
            "success": "#10b981",
            "input_bg": "#0b1220",
        }
        self.root.configure(bg=self.colors["bg"])

        style = ttk.Style(self.root)
        style.theme_use("clam")

        style.configure("TNotebook", background=self.colors["bg"], borderwidth=0)
        style.configure(
            "TNotebook.Tab",
            background=self.colors["panel"],
            foreground=self.colors["muted"],
            padding=[18, 10],
            font=("Segoe UI", 10, "bold"),
            borderwidth=0,
        )
        style.map(
            "TNotebook.Tab",
            background=[("selected", self.colors["accent"])],
            foreground=[("selected", "#ffffff")],
        )

        style.configure("TFrame", background=self.colors["bg"])
        style.configure(
            "Card.TLabelframe",
            background=self.colors["card"],
            foreground=self.colors["text"],
            bordercolor=self.colors["border"],
            relief="solid",
            borderwidth=1,
        )
        style.configure(
            "Card.TLabelframe.Label",
            background=self.colors["card"],
            foreground="#38bdf8",
            font=("Segoe UI", 10, "bold"),
        )
        style.configure(
            "Studio.Horizontal.TProgressbar",
            troughcolor=self.colors["input_bg"],
            background=self.colors["success"],
            bordercolor=self.colors["border"],
            lightcolor=self.colors["success"],
            darkcolor=self.colors["success"],
            thickness=14,
        )

    def make_entry(self, parent, textvariable=None, width=50):
        return tk.Entry(
            parent,
            textvariable=textvariable,
            width=width,
            bg=self.colors["input_bg"],
            fg=self.colors["text"],
            insertbackground=self.colors["text"],
            relief="flat",
            highlightthickness=1,
            highlightbackground=self.colors["border"],
            highlightcolor="#38bdf8",
            font=("Segoe UI", 10),
        )

    def make_button(self, parent, text, command, bg=None, fg="#ffffff", font_size=10):
        return tk.Button(
            parent,
            text=text,
            command=command,
            bg=bg or self.colors["secondary"],
            fg=fg,
            activebackground=bg or self.colors["secondary_hover"],
            activeforeground="#ffffff",
            relief="flat",
            cursor="hand2",
            font=("Segoe UI", font_size, "bold"),
            padx=12,
            pady=6,
        )

    def build_ui(self):
        header = tk.Frame(self.root, bg=self.colors["panel"], padx=18, pady=12)
        header.pack(fill="x")

        tk.Label(
            header,
            text="YouTube Channel Studio",
            bg=self.colors["panel"],
            fg=self.colors["text"],
            font=("Segoe UI", 16, "bold"),
        ).pack(anchor="w")
        tk.Label(
            header,
            text="Archive channels with full metadata folders  •  Upload selected video folders to another channel",
            bg=self.colors["panel"],
            fg=self.colors["muted"],
            font=("Segoe UI", 9),
        ).pack(anchor="w", pady=(2, 0))

        self.notebook = ttk.Notebook(self.root)
        self.notebook.pack(fill="both", expand=True, padx=14, pady=(10, 6))

        self.download_tab = ttk.Frame(self.notebook)
        self.upload_tab = ttk.Frame(self.notebook)

        self.notebook.add(self.download_tab, text="  1. Download Channel  ")
        self.notebook.add(self.upload_tab, text="  2. Upload to Channel  ")

        self.build_download_tab()
        self.build_upload_tab()

        bottom = tk.Frame(self.root, bg=self.colors["bg"], padx=14, pady=4)
        bottom.pack(fill="both", expand=False, pady=(0, 8))

        prog_top = tk.Frame(bottom, bg=self.colors["bg"])
        prog_top.pack(fill="x", pady=(2, 4))
        self.status_label = tk.Label(
            prog_top,
            text="Ready",
            bg=self.colors["bg"],
            fg=self.colors["muted"],
            font=("Segoe UI", 9, "bold"),
        )
        self.status_label.pack(side="left")
        self.pct_label = tk.Label(
            prog_top,
            text="0%",
            bg=self.colors["bg"],
            fg="#38bdf8",
            font=("Consolas", 9, "bold"),
        )
        self.pct_label.pack(side="right")

        self.progress = ttk.Progressbar(
            bottom,
            style="Studio.Horizontal.TProgressbar",
            orient="horizontal",
            mode="determinate",
            maximum=100,
        )
        self.progress.pack(fill="x", pady=(0, 6))

        tk.Label(
            bottom,
            text="Activity Log",
            bg=self.colors["bg"],
            fg=self.colors["muted"],
            font=("Segoe UI", 9, "bold"),
        ).pack(anchor="w")

        self.log_box = tk.Text(
            bottom,
            height=7,
            state="disabled",
            bg=self.colors["input_bg"],
            fg="#e2e8f0",
            insertbackground=self.colors["text"],
            relief="flat",
            highlightthickness=1,
            highlightbackground=self.colors["border"],
            font=("Consolas", 9),
            padx=8,
            pady=6,
        )
        self.log_box.pack(fill="x", pady=(2, 0))

    def build_download_tab(self):
        wrap = tk.Frame(self.download_tab, bg=self.colors["bg"], padx=6, pady=8)
        wrap.pack(fill="both", expand=True)

        source_card = ttk.LabelFrame(wrap, text="Source Channel & Backup Destination", style="Card.TLabelframe", padding=12)
        source_card.pack(fill="x", pady=(0, 10))

        tk.Label(source_card, text="Source YouTube Channel / Playlist URL:", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).grid(row=0, column=0, sticky="w", pady=(0, 4))
        self.dl_url_entry = self.make_entry(source_card, width=82)
        self.dl_url_entry.grid(row=1, column=0, columnspan=2, sticky="ew", pady=(0, 10))

        tk.Label(source_card, text="Save Root Folder:", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).grid(row=2, column=0, sticky="w", pady=(0, 4))
        dir_row = tk.Frame(source_card, bg=self.colors["card"])
        dir_row.grid(row=3, column=0, columnspan=2, sticky="ew")

        self.dl_dir_var = tk.StringVar(value=os.path.join(os.path.expanduser("~"), "YouTube_Backups"))
        self.dl_dir_entry = self.make_entry(dir_row, textvariable=self.dl_dir_var, width=68)
        self.dl_dir_entry.pack(side="left", fill="x", expand=True)
        self.make_button(dir_row, "Browse...", self.browse_dl_folder, bg=self.colors["panel"]).pack(side="left", padx=(8, 0))

        source_card.columnconfigure(0, weight=1)

        opts_card = ttk.LabelFrame(wrap, text="Per-Video Folder Files & Metadata", style="Card.TLabelframe", padding=12)
        opts_card.pack(fill="x", pady=(0, 10))

        self.opt_thumb = tk.BooleanVar(value=True)
        self.opt_subs = tk.BooleanVar(value=True)
        self.opt_json = tk.BooleanVar(value=True)
        self.opt_comments = tk.BooleanVar(value=False)

        check_style = {"bg": self.colors["card"], "fg": self.colors["text"], "selectcolor": self.colors["input_bg"], "activebackground": self.colors["card"], "activeforeground": self.colors["text"], "font": ("Segoe UI", 9)}
        tk.Checkbutton(opts_card, text="Thumbnail Image (.jpg)", variable=self.opt_thumb, **check_style).grid(row=0, column=0, sticky="w", padx=(0, 24), pady=3)
        tk.Checkbutton(opts_card, text="Subtitles (.srt / auto)", variable=self.opt_subs, **check_style).grid(row=0, column=1, sticky="w", pady=3)
        tk.Checkbutton(opts_card, text="Raw Metadata (.info.json)", variable=self.opt_json, **check_style).grid(row=1, column=0, sticky="w", padx=(0, 24), pady=3)
        tk.Checkbutton(opts_card, text="Comments in JSON (slower)", variable=self.opt_comments, **check_style).grid(row=1, column=1, sticky="w", pady=3)

        self.dl_start_btn = self.make_button(
            wrap,
            "Start Downloading Channel",
            self.start_download_thread,
            bg=self.colors["accent"],
            font_size=11,
        )
        self.dl_start_btn.pack(fill="x", pady=(4, 0))

    def build_upload_tab(self):
        wrap = tk.Frame(self.upload_tab, bg=self.colors["bg"], padx=6, pady=6)
        wrap.pack(fill="both", expand=True)

        dest_card = ttk.LabelFrame(wrap, text="Destination Channel & OAuth Credentials", style="Card.TLabelframe", padding=10)
        dest_card.pack(fill="x", pady=(0, 8))

        tk.Label(dest_card, text="Target Channel URL:", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).grid(row=0, column=0, sticky="w")
        self.target_url_entry = self.make_entry(dest_card, width=44)
        self.target_url_entry.grid(row=1, column=0, sticky="ew", padx=(0, 10), pady=(2, 6))

        tk.Label(dest_card, text="Privacy Status:", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).grid(row=0, column=1, sticky="w")
        self.privacy_var = tk.StringVar(value="unlisted")
        privacy_combo = ttk.Combobox(dest_card, textvariable=self.privacy_var, values=["private", "unlisted", "public"], state="readonly", width=14)
        privacy_combo.grid(row=1, column=1, sticky="w", pady=(2, 6))

        tk.Label(dest_card, text="OAuth client_secret.json:", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).grid(row=2, column=0, columnspan=2, sticky="w")
        auth_row = tk.Frame(dest_card, bg=self.colors["card"])
        auth_row.grid(row=3, column=0, columnspan=2, sticky="ew", pady=(2, 0))

        self.secrets_var = tk.StringVar(value=DEFAULT_CLIENT_SECRETS)
        self.make_entry(auth_row, textvariable=self.secrets_var, width=62).pack(side="left", fill="x", expand=True)
        self.make_button(auth_row, "Select JSON...", self.browse_secrets_file, bg=self.colors["panel"]).pack(side="left", padx=(8, 0))

        dest_card.columnconfigure(0, weight=1)

        pkg_card = ttk.LabelFrame(wrap, text="Selected Video Folder & Metadata Preview", style="Card.TLabelframe", padding=10)
        pkg_card.pack(fill="both", expand=True, pady=(0, 8))

        folder_row = tk.Frame(pkg_card, bg=self.colors["card"])
        folder_row.pack(fill="x", pady=(0, 6))

        self.video_folder_var = tk.StringVar(value="")
        self.make_entry(folder_row, textvariable=self.video_folder_var, width=60).pack(side="left", fill="x", expand=True)
        self.make_button(folder_row, "Select Video Folder...", self.browse_video_folder, bg=self.colors["secondary"]).pack(side="left", padx=(8, 0))

        self.detected_file_label = tk.Label(
            pkg_card,
            text="Video file: None selected  |  Thumbnail: None",
            bg=self.colors["card"],
            fg=self.colors["muted"],
            font=("Segoe UI", 8),
        )
        self.detected_file_label.pack(anchor="w", pady=(0, 6))

        tk.Label(pkg_card, text="Title:", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).pack(anchor="w")
        self.up_title_var = tk.StringVar()
        self.make_entry(pkg_card, textvariable=self.up_title_var, width=82).pack(fill="x", pady=(2, 6))

        tk.Label(pkg_card, text="Tags (comma-separated):", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).pack(anchor="w")
        self.up_tags_var = tk.StringVar()
        self.make_entry(pkg_card, textvariable=self.up_tags_var, width=82).pack(fill="x", pady=(2, 6))

        tk.Label(pkg_card, text="Description:", bg=self.colors["card"], fg=self.colors["text"], font=("Segoe UI", 9, "bold")).pack(anchor="w")
        self.up_desc_text = tk.Text(
            pkg_card,
            height=4,
            bg=self.colors["input_bg"],
            fg=self.colors["text"],
            insertbackground=self.colors["text"],
            relief="flat",
            highlightthickness=1,
            highlightbackground=self.colors["border"],
            font=("Segoe UI", 9),
            padx=6,
            pady=4,
        )
        self.up_desc_text.pack(fill="both", expand=True, pady=(2, 0))

        self.up_start_btn = self.make_button(
            wrap,
            "Upload Selected Folder to Channel",
            self.start_upload_thread,
            bg=self.colors["success"],
            font_size=11,
        )
        self.up_start_btn.pack(fill="x")

    def browse_dl_folder(self):
        folder = filedialog.askdirectory(initialdir=self.dl_dir_var.get() or os.path.expanduser("~"))
        if folder:
            self.dl_dir_var.set(folder)

    def browse_secrets_file(self):
        path = filedialog.askopenfilename(
            initialdir=os.path.dirname(self.secrets_var.get() or APP_DIR),
            filetypes=[("JSON files", "*.json"), ("All files", "*.*")],
        )
        if path:
            self.secrets_var.set(path)

    def browse_video_folder(self):
        initial = self.dl_dir_var.get() if os.path.isdir(self.dl_dir_var.get()) else os.path.expanduser("~")
        folder = filedialog.askdirectory(initialdir=initial)
        if not folder:
            return

        self.video_folder_var.set(folder)
        meta = load_folder_metadata(folder)
        self.up_title_var.set(meta["title"])
        self.up_tags_var.set(meta["tags"])
        self.up_desc_text.delete("1.0", tk.END)
        self.up_desc_text.insert("1.0", meta["description"])

        vid_name = os.path.basename(meta["video_file"]) if meta["video_file"] else "Not found!"
        thumb_name = os.path.basename(meta["thumbnail_file"]) if meta["thumbnail_file"] else "None"
        self.detected_file_label.config(text=f"Video file: {vid_name}  |  Thumbnail: {thumb_name}")
        self.log(f"[LOADED] Folder '{os.path.basename(folder)}' (video: {vid_name})")

    def log(self, message: str):
        self.root.after(0, self._append_log, message)

    def _append_log(self, message: str):
        self.log_box.config(state="normal")
        self.log_box.insert(tk.END, message + "\n")
        self.log_box.see(tk.END)
        self.log_box.config(state="disabled")

    def set_progress(self, pct: float, status_text: str = None):
        clamped = max(0.0, min(100.0, pct))
        self.root.after(0, lambda: self._update_progress_ui(clamped, status_text))

    def _update_progress_ui(self, pct: float, status_text: str = None):
        self.progress.config(value=pct)
        self.pct_label.config(text=f"{pct:.1f}%")
        if status_text is not None:
            self.status_label.config(text=status_text)

    def set_busy_state(self, busy: bool):
        self.is_busy = busy
        state = "disabled" if busy else "normal"
        self.dl_start_btn.config(state=state)
        self.up_start_btn.config(state=state)

    def start_download_thread(self):
        if self.is_busy:
            return
        url = self.dl_url_entry.get().strip()
        output_dir = self.dl_dir_var.get().strip()
        if not url:
            messagebox.showwarning("Missing URL", "Please enter a source YouTube channel or playlist URL.")
            return

        self.set_busy_state(True)
        self.set_progress(0, "Downloading channel...")
        threading.Thread(target=self.run_download, args=(url, output_dir), daemon=True).start()

    def dl_progress_hook(self, d):
        if d["status"] == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            downloaded = d.get("downloaded_bytes", 0)
            if total:
                pct = (downloaded / total) * 100
                title = os.path.basename(d.get("filename", "video"))
                self.set_progress(pct, f"Downloading: {title[:45]}")
        elif d["status"] == "finished":
            filename = os.path.basename(d.get("filename", ""))
            self.log(f"[SAVED] {filename}")
            self.set_progress(100, "Processing file...")

    def run_download(self, url: str, output_dir: str):
        os.makedirs(output_dir, exist_ok=True)
        self.log(f"[START] Channel download: {url}")

        outtmpl = os.path.join(
            output_dir,
            "%(uploader)s",
            "%(upload_date)s - %(title).100B [%(id)s]",
            "%(title).100B.%(ext)s",
        )
        archive_file = os.path.join(output_dir, "downloaded_archive.txt")

        ydl_opts = {
            "outtmpl": outtmpl,
            "format": "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
            "merge_output_format": "mp4",
            "download_archive": archive_file,
            "ignoreerrors": True,
            "writedescription": True,
            "writeinfojson": self.opt_json.get(),
            "writethumbnail": self.opt_thumb.get(),
            "writesubtitles": self.opt_subs.get(),
            "writeautomaticsub": self.opt_subs.get(),
            "subtitleslangs": ["en.*", "hi.*"],
            "getcomments": self.opt_comments.get(),
            "progress_hooks": [self.dl_progress_hook],
        }

        if self.opt_thumb.get():
            ydl_opts["postprocessors"] = [{"key": "FFmpegThumbnailsConvertor", "format": "jpg"}]

        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(url, download=True)
                if info:
                    entries = info.get("entries", [info])
                    for entry in entries:
                        if not entry:
                            continue
                        try:
                            filename = ydl.prepare_filename(entry)
                            folder = os.path.dirname(filename)
                            if os.path.isdir(folder):
                                format_metadata_txt(entry, folder)
                        except Exception:
                            pass

            self.set_progress(100, "Channel archive complete")
            self.log("[DONE] Channel download finished.")
            self.root.after(0, lambda: messagebox.showinfo("Complete", "Channel download finished!"))
        except Exception as e:
            self.set_progress(0, "Download error")
            self.log(f"[ERROR] {e}")
            self.root.after(0, lambda err=e: messagebox.showerror("Download Error", str(err)))
        finally:
            self.root.after(0, lambda: self.set_busy_state(False))

    def start_upload_thread(self):
        if self.is_busy:
            return

        folder = self.video_folder_var.get().strip()
        target_url = self.target_url_entry.get().strip()
        title = self.up_title_var.get().strip()
        tags_raw = self.up_tags_var.get().strip()
        description = self.up_desc_text.get("1.0", tk.END).strip()
        privacy = self.privacy_var.get()
        secrets_path = self.secrets_var.get().strip()

        if not folder or not os.path.isdir(folder):
            messagebox.showwarning("Missing Folder", "Please select a video folder first.")
            return

        meta = load_folder_metadata(folder)
        video_file = meta["video_file"]
        thumb_file = meta["thumbnail_file"]

        if not video_file or not os.path.isfile(video_file):
            messagebox.showerror("No Video Found", "Could not find a video file (.mp4, .mkv, .webm, etc.) in the selected folder.")
            return

        if not title:
            messagebox.showwarning("Missing Title", "Please provide a video title.")
            return

        tags = [t.strip() for t in tags_raw.split(",") if t.strip()]

        self.set_busy_state(True)
        self.set_progress(0, "Authenticating with YouTube...")
        threading.Thread(
            target=self.run_upload,
            args=(video_file, thumb_file, title, description, tags, privacy, target_url, secrets_path),
            daemon=True,
        ).start()

    def run_upload(
        self,
        video_file: str,
        thumb_file: str,
        title: str,
        description: str,
        tags: list,
        privacy: str,
        target_url: str,
        secrets_path: str,
    ):
        try:
            youtube = get_youtube_service(secrets_path, DEFAULT_TOKEN_PATH, log_fn=self.log)

            ch_resp = youtube.channels().list(part="id,snippet", mine=True).execute()
            ch_items = ch_resp.get("items", [])
            if ch_items:
                ch_id = ch_items[0]["id"]
                ch_title = ch_items[0]["snippet"].get("title", "Unknown")
                self.log(f"[AUTH] Authorized channel: {ch_title} (ID: {ch_id})")
                if target_url and ch_id not in target_url:
                    self.log(
                        f"[WARN] Target URL '{target_url}' does not contain authorized channel ID '{ch_id}'. "
                        "Make sure you signed into the target channel's Google account during OAuth."
                    )

            body = {
                "snippet": {
                    "title": title[:100],
                    "description": description[:5000],
                    "tags": tags[:30],
                    "categoryId": "22",
                },
                "status": {
                    "privacyStatus": privacy,
                },
            }

            file_size = os.path.getsize(video_file)
            self.log(f"[UPLOAD] Uploading '{os.path.basename(video_file)}' ({file_size / (1024*1024):.1f} MB) as {privacy}...")

            media = MediaFileUpload(video_file, chunksize=1024 * 1024 * 4, resumable=True)
            request = youtube.videos().insert(part="snippet,status", body=body, media_body=media)

            response = None
            while response is None:
                status, response = request.next_chunk()
                if status:
                    pct = status.progress() * 100
                    self.set_progress(pct, f"Uploading ({pct:.1f}%)...")

            video_id = response.get("id")
            self.log(f"[SUCCESS] Uploaded video! ID: {video_id} | URL: https://youtu.be/{video_id}")

            if thumb_file and os.path.isfile(thumb_file) and video_id:
                try:
                    self.set_progress(98, "Uploading custom thumbnail...")
                    youtube.thumbnails().set(
                        videoId=video_id,
                        media_body=MediaFileUpload(thumb_file),
                    ).execute()
                    self.log(f"[THUMBNAIL] Applied {os.path.basename(thumb_file)}")
                except Exception as te:
                    self.log(f"[WARN] Thumbnail upload skipped/failed: {te}")

            self.set_progress(100, "Upload complete")
            self.root.after(0, lambda vid=video_id: messagebox.showinfo("Upload Complete", f"Uploaded successfully!\nVideo ID: {vid}"))
        except Exception as e:
            self.set_progress(0, "Upload error")
            self.log(f"[ERROR] {e}")
            self.root.after(0, lambda err=e: messagebox.showerror("Upload Error", str(err)))
        finally:
            self.root.after(0, lambda: self.set_busy_state(False))


if __name__ == "__main__":
    root = tk.Tk()
    app = YouTubeStudioApp(root)
    root.mainloop()
