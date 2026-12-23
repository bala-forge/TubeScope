import os
import json
import threading
import tkinter as tk
from tkinter import ttk, filedialog, messagebox
import yt_dlp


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


class YouTubeArchiverApp:
    def __init__(self, root):
        self.root = root
        self.root.title("YouTube Channel Archiver")
        self.root.geometry("650x520")
        self.root.resizable(False, False)

        self.is_downloading = False
        self.create_widgets()

    def create_widgets(self):
        pad = {"padx": 12, "pady": 6}

        # Channel URL
        tk.Label(self.root, text="YouTube Channel / Playlist URL:", font=("Arial", 10, "bold")).pack(anchor="w", **pad)
        self.url_entry = tk.Entry(self.root, width=78, font=("Arial", 10))
        self.url_entry.pack(**pad)

        # Output Directory
        tk.Label(self.root, text="Save Location (Root Folder):", font=("Arial", 10, "bold")).pack(anchor="w", **pad)
        dir_frame = tk.Frame(self.root)
        dir_frame.pack(fill="x", padx=12)

        self.dir_var = tk.StringVar(value=os.path.join(os.path.expanduser("~"), "YouTube_Backups"))
        self.dir_entry = tk.Entry(dir_frame, textvariable=self.dir_var, width=62, font=("Arial", 10))
        self.dir_entry.pack(side="left", pady=4)
        tk.Button(dir_frame, text="Browse...", command=self.browse_folder).pack(side="right", padx=4)

        # Checkboxes for extra metadata
        opt_frame = tk.LabelFrame(self.root, text="Options (Saved inside each video's folder)", padx=10, pady=8)
        opt_frame.pack(fill="x", padx=12, pady=10)

        self.opt_thumb = tk.BooleanVar(value=True)
        self.opt_subs = tk.BooleanVar(value=True)
        self.opt_json = tk.BooleanVar(value=True)
        self.opt_comments = tk.BooleanVar(value=False)

        tk.Checkbutton(opt_frame, text="Download Thumbnail (.jpg)", variable=self.opt_thumb).grid(row=0, column=0, sticky="w")
        tk.Checkbutton(opt_frame, text="Download Subtitles (.srt)", variable=self.opt_subs).grid(row=0, column=1, sticky="w", padx=20)
        tk.Checkbutton(opt_frame, text="Save Raw JSON (.info.json)", variable=self.opt_json).grid(row=1, column=0, sticky="w")
        tk.Checkbutton(opt_frame, text="Include Comments (Slower)", variable=self.opt_comments).grid(row=1, column=1, sticky="w", padx=20)

        # Start Button
        self.start_btn = tk.Button(
            self.root,
            text="Start Downloading Channel",
            command=self.start_thread,
            bg="#d93025",
            fg="white",
            font=("Arial", 11, "bold"),
            height=2
        )
        self.start_btn.pack(fill="x", padx=12, pady=8)

        # Progress Bar
        self.progress = ttk.Progressbar(self.root, orient="horizontal", mode="determinate")
        self.progress.pack(fill="x", padx=12, pady=4)

        # Log Box
        tk.Label(self.root, text="Status Log:", font=("Arial", 9, "bold")).pack(anchor="w", padx=12)
        self.log_box = tk.Text(self.root, height=11, state="disabled", bg="#1e1e1e", fg="#d4d4d4", font=("Consolas", 9))
        self.log_box.pack(fill="both", expand=True, padx=12, pady=(0, 12))

    def browse_folder(self):
        folder = filedialog.askdirectory(initialdir=self.dir_var.get())
        if folder:
            self.dir_var.set(folder)

    def log(self, message: str):
        self.root.after(0, self._append_log, message)

    def _append_log(self, message: str):
        self.log_box.config(state="normal")
        self.log_box.insert(tk.END, message + "\n")
        self.log_box.see(tk.END)
        self.log_box.config(state="disabled")

    def progress_hook(self, d):
        if d["status"] == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate")
            downloaded = d.get("downloaded_bytes", 0)
            if total:
                percent = (downloaded / total) * 100
                self.root.after(0, lambda p=percent: self.progress.config(value=p))
        elif d["status"] == "finished":
            filename = os.path.basename(d.get("filename", ""))
            self.log(f"[SAVED] {filename}")
            self.root.after(0, lambda: self.progress.config(value=100))

    def post_hook(self, info_dict):
        """Runs after each video finishes to generate metadata.txt inside its folder."""
        filepath = info_dict.get("_filename") or info_dict.get("filepath")
        if filepath:
            video_folder = os.path.dirname(filepath)
            if os.path.isdir(video_folder):
                format_metadata_txt(info_dict, video_folder)
                self.log(f"[METADATA] Created metadata.txt in: {os.path.basename(video_folder)}")

    def start_thread(self):
        if self.is_downloading:
            return
        url = self.url_entry.get().strip()
        output_dir = self.dir_var.get().strip()

        if not url:
            messagebox.showwarning("Missing URL", "Please enter a YouTube channel or playlist URL.")
            return

        self.is_downloading = True
        self.start_btn.config(state="disabled", text="Downloading...")
        self.progress.config(value=0)
        threading.Thread(target=self.run_download, args=(url, output_dir), daemon=True).start()

    def run_download(self, url: str, output_dir: str):
        os.makedirs(output_dir, exist_ok=True)
        self.log(f"Starting archive for: {url}")
        self.log(f"Saving to: {output_dir}\n")

        # Creates a dedicated folder per video:
        # <Channel>/<YYYYMMDD - Video Title [VideoID]>/<Video Title>.mp4
        outtmpl = os.path.join(
            output_dir,
            "%(uploader)s",
            "%(upload_date)s - %(title).100B [%(id)s]",
            "%(title).100B.%(ext)s"
        )

        # Keep track of downloaded videos so re-running skips already-backed-up videos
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
            "subtitleslangs": ["en.*", "hi.*"],  # Downloads English & Hindi subtitles if available
            "getcomments": self.opt_comments.get(),
            "progress_hooks": [self.progress_hook],
            "postprocessor_hooks": [],
        }

        if self.opt_thumb.get():
            ydl_opts["postprocessors"] = [{
                "key": "FFmpegThumbnailsConvertor",
                "format": "jpg",
            }]

        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                # Extract info and trigger metadata.txt generation for each downloaded video
                ydl.params["outtmpl"] = {"default": outtmpl}
                info = ydl.extract_info(url, download=True)

                if info:
                    entries = info.get("entries", [info])
                    for entry in entries:
                        if not entry:
                            continue
                        # Resolve the exact folder created by yt-dlp
                        try:
                            filename = ydl.prepare_filename(entry)
                            folder = os.path.dirname(filename)
                            if os.path.isdir(folder):
                                format_metadata_txt(entry, folder)
                        except Exception:
                            pass

            self.log("\n=== DONE! All videos and metadata have been archived. ===")
            self.root.after(0, lambda: messagebox.showinfo("Complete", "Channel archive finished successfully!"))
        except Exception as e:
            self.log(f"\n[ERROR] {e}")
            self.root.after(0, lambda err=e: messagebox.showerror("Error", str(err)))
        finally:
            self.is_downloading = False
            self.root.after(0, lambda: self.start_btn.config(state="normal", text="Start Downloading Channel"))


if __name__ == "__main__":
    root = tk.Tk()
    app = YouTubeArchiverApp(root)
    root.mainloop()
