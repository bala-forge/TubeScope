# TubeScope

**A free YouTube helper that runs on your own computer.** Find what's trending, research keywords, cut vertical Shorts from long videos, and upload or schedule videos to your channel, all from one dashboard in your browser.

![TubeScope live discovery: trending YouTube videos, rising Google topics and live keywords](docs/screenshots/01-live-discovery.png)

- Runs only on your computer at `http://127.0.0.1:5000`. Nothing is hosted online.
- Uses your own Google login. Your passwords and keys never leave your machine except to Google.
- No AI service, no subscription. Research works even before you connect a channel.

## See it in action

These are real screenshots of TubeScope working with live data.

| | |
| --- | --- |
| ![Live discovery](docs/screenshots/01-live-discovery.png) **1. Live discovery.** Trending YouTube videos with views per hour, rising Google topics and live keywords for your country, state and language. | ![Trend explorer](docs/screenshots/02-trend-explorer.png) **2. Trend explorer.** Today's Google searches ranked by volume, how recent they are and an opportunity score. Save them or export to CSV. |
| ![Keywords](docs/screenshots/03-keywords.png) **3. Keywords.** Type a topic to compare Google and YouTube suggestions and see matching videos from the last hour, day, week, month or year. | ![Shorts studio](docs/screenshots/04-shorts-studio.png) **4. Shorts studio.** Pick source videos and TubeScope cuts 9:16 Shorts by scene, tracking the main subject so it stays in frame. |
| ![Upload and schedule](docs/screenshots/05-upload-schedule.png) **5. Upload & schedule.** Fill in title, description and tags, choose Short or Video, and publish now or at a set time. | ![Settings](docs/screenshots/06-settings-account.png) **6. Settings.** Connect your YouTube channel, add more upload channels and turn on Analytics. |

## Set it up in 6 simple steps

TubeScope is tested on **Ubuntu 24.04 Linux** (it needs Python 3.12 or newer). It should also work on macOS. Windows is not supported.

### Step 1. Install the tools it needs (one time)

Open a terminal and run:

```sh
sudo apt update
sudo apt install -y git python3 python3-venv python3-pip ffmpeg nodejs
```

This installs Git (to download TubeScope), Python 3.12 or newer (to run it), FFmpeg (to cut and convert videos) and Node.js (needed for YouTube downloads).

On macOS with [Homebrew](https://brew.sh): `brew install git python ffmpeg node`.

### Step 2. Download TubeScope

```sh
git clone https://github.com/bala-forge/TubeScope.git
cd TubeScope
```

No Git? Click the green **Code** button on this page → **Download ZIP**, unzip it, and open a terminal in that folder.

### Step 3. Prepare it (one time, about 2 minutes)

```sh
python3 -m venv venv
venv/bin/python -m pip install -r requirements.txt
```

### Step 4. Start TubeScope

```sh
./TubeScope.sh
```

Your browser opens the dashboard at http://127.0.0.1:5000. If it doesn't, open that address yourself.

- **Keep the terminal window open** while you use TubeScope. Closing it stops the app.
- To stop TubeScope, click the terminal and press **Ctrl + C**.
- Next time, you only need Step 4: open a terminal in the TubeScope folder and run `./TubeScope.sh`.

You can already use **Trend explorer** and **Keywords** now, without connecting a channel.

### Just want trending videos? Use a free API key (optional, about 2 minutes)

Google Trends and keyword suggestions are public, so they work right away. **YouTube videos are different:** YouTube only shares trending videos, search results and view counts through its official *YouTube Data API*, and Google requires every app to identify itself to count a free daily limit. You can do that in one of two ways:

| | Free API key | YouTube login (Step 5) |
| --- | --- | --- |
| Trending videos, video search, view counts | ✅ | ✅ |
| Upload and schedule videos | ❌ | ✅ |
| Your own channel's stats and Analytics | ❌ | ✅ |
| Gives access to your channel | No, public data only | Yes |

If you only want to research videos, the API key is the quickest:

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project (top bar → project selector → **New project** → **Create**), or pick an existing one.
2. Open [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and click **Enable**.
3. Open [Credentials](https://console.cloud.google.com/apis/credentials) → **Create credentials** → **API key**. Copy the key (it starts with `AIza`).
4. Recommended: click the new key → **API restrictions** → **Restrict key** → tick **YouTube Data API v3** → **Save**. Now the key can only read YouTube data.
5. In the TubeScope folder, create your settings file and open it:

   ```sh
   cp tubescope.config.example.json tubescope.config.json
   nano tubescope.config.json
   ```

   Paste your key between the quotes after `"youtube_api_key"`, so the line looks like `"youtube_api_key": "AIza...your key...",`. In nano, save with **Ctrl + O**, **Enter**, then exit with **Ctrl + X**.
6. Restart TubeScope: press **Ctrl + C** in its terminal, then run `./TubeScope.sh` again. **Settings** now shows **API key saved**, and trending videos load.

The free limit is 10,000 units a day. Loading a trending chart costs about 1 unit; each video search costs about 100, so roughly 100 searches a day. `tubescope.config.json` is never added to Git. Keep the key private, because anyone with it can use up your daily limit.

### Step 5. Connect your YouTube channel (one time, about 10 minutes)

Uploading, your channel's stats and Analytics need your permission from Google (this also makes trending videos work, so you don't need the API key above). You make a free "key" for TubeScope in Google Cloud, then sign in once.

**A. Create your Google key file**

1. Open [Google Cloud Console](https://console.cloud.google.com/) and sign in with the Google account that owns your YouTube channel.
2. At the top, click the project selector → **New project** → give it any name (for example *TubeScope*) → **Create**. Make sure the new project is selected.
3. Open [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and click **Enable**.
   Optional, for channel reports: also enable [YouTube Analytics API](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com).
4. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and click **Get started**. Enter an app name (for example *TubeScope*) and your email, choose **External**, and finish.
5. Go to **Audience** → **Test users** → **Add users**, and add your own Google email address.
6. Go to **Clients** → **Create client** → Application type **Desktop app** → **Create** → **Download JSON**. Keep this file private.

**B. Connect it in TubeScope**

1. In TubeScope, open **Settings** (bottom left).
2. Under **Google desktop OAuth client**, click **Browse**, choose the JSON file you downloaded, and click **Save client**.
3. At the top of Settings, click **Connect YouTube**. A Google page opens.
4. Choose your Google account, then your channel. Google may warn that the app isn't verified. That's expected for your own key: click **Continue**. Allow both YouTube permissions.
5. Back in Settings, click **Verify channel**. Your channel name appears. You're connected.

**Upload to more than one channel?** In Settings → **Additional upload channels**, click **Add upload channel** and sign in to the other channel (for example a Brand Account). Then choose it under **Upload channel** when you upload.

Stuck? The full guide with troubleshooting is in **[CHANNEL_SETUP.md](CHANNEL_SETUP.md)**.

### Step 6. Use it every day

| I want to… | Open | What to do |
| --- | --- | --- |
| See what's trending right now | **Live discovery** | Pick your country, state and language. Click a topic to research it. |
| Find good search keywords | **Keywords** | Type a topic, choose a time period, compare Google and YouTube suggestions. |
| Make Shorts from a long video | **Shorts studio** | Click **Add** on a video (or **Import videos** from your computer), pick clip length and count, tick the permission box, click **Process Shorts**. Finished clips appear under **Review clips**. |
| Save videos to my computer | **Download** | Paste a channel, playlist or video link, choose videos, click download. They go to the `YouTube_Backups` folder in your home folder. |
| Upload or schedule a video | **Upload & schedule** | Choose a video, write title, description and tags, pick visibility and an optional time, click **Review upload**, then confirm. |
| Watch my channel's numbers | **Channel insights → My channel** | Views, likes and comments refresh every 10 minutes while TubeScope runs. |
| See progress or errors | **Activity** (bottom bar) | Shows every download, Shorts job and upload. |

**Good habits**

- Upload as **Private** first, check it in YouTube Studio, then make it public.
- Only download, edit and re-upload videos that you own or have permission to use.
- Keep the terminal open until **Activity** shows your uploads are finished.

### Update to the newest version

```sh
cd TubeScope
git pull
venv/bin/python -m pip install -r requirements.txt
```

### Common problems

| Problem | Fix |
| --- | --- |
| `./TubeScope.sh` says to set up Python first | Run Step 3 again inside the TubeScope folder. |
| `Permission denied` when starting | Run `chmod +x TubeScope.sh`, then try again. |
| Page doesn't open | Make sure the terminal is still running, then open http://127.0.0.1:5000. |
| Live discovery says "YouTube needs access" | Add a free API key (see *Just want trending videos?* above) or connect your channel in Step 5. |
| Google says "access denied" | Add your email under **Audience → Test users** in the same Google Cloud project (Step 5 A-5). |
| Downloads fail | Check that `node --version` shows 20 or newer (if not, install it from [nodejs.org](https://nodejs.org/)). Then update the downloader with `venv/bin/python -m pip install -U yt-dlp`. |
| Shorts or uploads fail to convert | Check that `ffmpeg -version` works. |

### Keep your account safe

Your Google key and logins are saved in `client_secret.json`, `token.json` and the `.upload-accounts/` folder inside TubeScope, and your API key in `tubescope.config.json`. Never share these files, post them online or add them to Git. TubeScope's `.gitignore` already keeps them out. To disconnect, use **Settings → Switch channel → Clear saved login**, and remove access at [Google Account connections](https://myaccount.google.com/connections).

### Automatic uploads (optional, advanced)

**Recommendations → Auto upload** and ROI auto-publishing post Creative Commons videos to one channel you choose. They are off until you configure them:

1. Connect the destination under **Settings → Additional upload channels**.
2. In `tubescope.config.json` (copy it from `tubescope.config.example.json` if you haven't yet), fill in `auto_upload_channel` with that channel's ID (starts with `UC`, shown in YouTube Studio → Settings → Channel → Advanced settings) and a short brand name. The name is added to titles and tags.
3. Restart TubeScope.

Even with a Creative Commons license, YouTube can demonetize or strike channels that mostly re-upload other people's videos. Read its [reused content policy](https://support.google.com/youtube/answer/1311392) first.

## Details

TubeScope is the local Flask dashboard in `yt_dashboard.py`. The two Tkinter utilities remain separate. Use Python 3.12 with FFmpeg and ffprobe installed.

## Start the app

Run `./TubeScope.sh` from the project folder, or use the Python command below. It opens [the dashboard](http://127.0.0.1:5000/) in your browser. Keep the terminal open during transfers.

```sh
venv/bin/python yt_dashboard.py
```

For a fresh installation, first run `python3 -m venv venv` and `venv/bin/python -m pip install -r requirements.txt`. The dashboard serves its own icons, font, scripts and styles. It is intended for local access only. Keep `client_secret.json` and `token.json` private.

## Rule-based tools

TubeScope uses local formulas, phrase matching and editable templates. It has no AI runtime, model download, inference account or subscription requirement. Live research needs internet access and remains subject to provider quotas. Open **Settings → How the tools work** for a quick guide.

| Tool | How to use it | Implementation |
| --- | --- | --- |
| Trends | Open **Trend explorer** and select **Saved matches** to find bookmarked phrases in the current market. Arrows compare changes in the same search estimate between two readings taken 5 minutes to 24 hours apart. | `engines/trends.py` |
| Video speed | Filter **Live discovery → Breakouts** to see videos at or above twice the sample median speed. A comparison requires five non-live videos and a positive median. Switch to recent views per hour to compare measured changes when available. | `static/engines/velocity.js` |
| Channels | **Compare channels** summarizes the current video sample by channel ID. Select a channel to see its most viewed video. **Channel insights** uses local tag groups. | `static/engines/channels.js` |
| Keywords | Filter by source and search intent. The intent filter recognizes common English, Telugu and Hindi patterns. Other phrases are grouped under General. | `engines/keywords.py`, `static/engines/keywords.js` |
| Repost picks | Select a reach score to see its six components. **My channel** limits results to channel matches. | `static/ranking.js` |
| Search demand | Compare five time windows, Google and YouTube interest, imported counts and matching videos. | `engines/interest.py`, `static/demand.js` |
| Channel growth | Compare views, watch time, traffic sources and subscribers gained per 1,000 views. | `engines/analytics.py`, `static/engines/growth.js` |
| Shorts studio | Find scene changes and pauses, render vertical clips and review metadata. | `engines/shorts.py`, `static/shorts.js` |

The Flask routes coordinate research, media processing and uploads. The market cache retains a single earlier set of public search estimates. The app keeps private channel readings in memory.

## State and language filters

In [Live discovery](http://127.0.0.1:5000/#live), select **India**, then choose a state and language directly above **Rising topics** and **Live keywords**. **All** resets both filters. The filters are shared with the Google tab of Trend explorer and the no-query Keywords feed. The market selector still controls the national YouTube chart.

State feeds use Google Trends subregions, including all 28 Indian states. The language filter uses the writing system in the phrase. English includes Latin-script transliterations. Languages sharing a script are grouped. National Google and YouTube autocomplete suggestions use local trending phrases as starting points. Their positions are relevance signals. The app cannot obtain state-level counts for individual autocomplete suggestions. A region with no matching topics remains empty.

## Monitor and manage your channel

Open [Channel insights → My channel](http://127.0.0.1:5000/#insights). A shared monitor checks the signed-in account every ten minutes while the dashboard server runs. Select 5, 10, 30 or 60 minutes or pause checks. **Check now** requests a new reading. The monitor rechecks the 30 latest uploads and available active broadcasts. It reports concurrent viewers when available, visibility, scheduled publication time, views, likes, comments and processing issues. Channel totals may be delayed or rounded. **Alerts** shows recent changes. **History** keeps up to 24 hours of in-memory readings. Monitoring starts again at the default interval when the app restarts. This uses YouTube Data API quota.

**Set up auto-backup** is optional. Confirm rights for the current channel to queue downloads when new public recordings appear after the first reading. Backups run only while monitoring is enabled for that account, require at least 1 GB free to start, and stop on pause, sign-out or restart. Check Activity for transfer outcomes. Confirmed publication batches run independently.

**Manage videos → Edit details** reads a video's current title, description and tags. To save edits, connect video management with the same channel and review the proposed changes. Google may require additional consent. The app checks ownership and rejects outdated edits before updating only the video snippet. Monitoring never edits or publishes videos on its own.

## Live discovery

Open [Live discovery](http://127.0.0.1:5000/#live) for YouTube charts, Google Trends and ranked keyword suggestions. Click **My niche** to choose a word from recent uploads or a tag from your archive. Use the top search bar or the mobile search icon to explore any topic. On other tabs the search bar opens Keywords. Topic searches check the last 24 hours, seven days or thirty days. The Google Trends panel continues to show the selected market. Without a topic, keyword suggestions follow the largest search in the current Trends feed.

Scroll the **Rising topics** and **Live keywords** lists independently, or use the arrows to move a page at a time. **Auto-scroll** advances one row every few seconds and wraps at the end. Hover, focus a row or open a dialog to pause. Each feed remembers its switch in the browser. Dashboard trends, Trend explorer and the Keywords suggestions list have the same controls when their content overflows. The Keywords feed ranks up to 120 autocomplete suggestions from multiple starting phrases. These rankings do not represent live search counts.

Automatic refresh checks visible research every ten minutes. To limit YouTube search quota, custom video searches are reused for thirty minutes. You can pause updates or refresh manually. Public Google trends may be cached for at least 30 seconds. Results carry timestamps. When a refresh fails, earlier results can be marked as cached. Average views per hour uses lifetime views. Recent views per hour requires two readings at least five minutes apart. The server stores a limited in-memory history for up to a day, with a preference for readings approximately one hour apart. Restarting the app clears this history.

## Repost picks

[Repost picks](http://127.0.0.1:5000/#repost) compares archived material with up to 30 recent uploads from the connected account. It matches uploads by video ID, checks channel IDs, and sets recent uploads and matching titles aside. Title matching cannot detect every duplicate. **My channel** limits results to connected-channel matches. Third-party material is a reference for a new recording. Check rights and refresh dated information before publishing.

- **Reach** combines recorded views (25 points), performance relative to the source median (30), like rate (10), shared channel terms (15), a current trend match (15) and a connected channel match (5). Very small samples have less weight.
- **Channel fit** prioritizes terms shared with your recent upload titles and tags. This can be a weak signal if the channel has little history.
- **Subscribers** uses an optional video-level Studio CSV with English headers for Content (video ID), Views and Subscribers or Subscribers gained. Export the table in YouTube Studio Analytics advanced mode. Rates use the views in the same file. The local server parses the CSV without saving the file. Refresh the browser or clear the report to remove the results.

The **Activity** strip stays at the bottom of every tab. Expand it for transfer logs. Starting a transfer leaves the current screen open. The full Activity page remains available in the sidebar. Closing the terminal will interrupt running work.

## Research a video

1. **Channel insights** groups backed-up videos by recurring tags. It compares their median views with the median for that channel. A breakout has at least twice the channel median. Use the sample size to judge whether a topic is worth investigating. Videos can have multiple tags.
2. **Trend explorer** starts with India. Select another country or *World sample* to see ten country feeds together. Sort by volume, recency or opportunity. A topic opens related reporting and keyword research. Opportunity awards up to 70 points for approximate search traffic on a logarithmic scale and 30 for freshness over the first day. It cannot predict views. Google Trends feeds are cached for ten minutes. Unavailable regions and stale results are marked.
3. **Keywords** compares up to ten suggestions from each public autocomplete service. Change the language or country, or select *No country filter*. Results can still depend on the provider's location and language defaults. *Both sources* highlights overlapping phrases. The best rank scores 60 points at first place and falls by 5 per position. A second source adds 40 points at first place and falls by 3 per position. *Compare* opens relative interest for two to five phrases on Google Trends.
4. **Monthly volume** comes from a [Google Ads Keyword Planner](https://ads.google.com/aw/keywordplanner/home) export. Choose the desired geography and period there. Import a CSV up to 5 MB with English headers `Keyword` and `Avg. monthly searches`. The table shows up to 1,000 numeric estimates, sorted high to low. Ranges are omitted. Competition describes advertisers. Autocomplete ranks and trending search counts do not measure monthly volume or provide a complete global ranking.
5. **Recommendations → Auto upload** runs in this tab. Choose a session limit and start public uploads to the channel set in `tubescope.config.json` (see [Automatic uploads](#automatic-uploads)). Every 30 minutes it checks five leading regional trends and autocomplete. Repeated topics trigger a YouTube Creative Commons search for videos over 30 seconds and up to 15 minutes long, published in the last day. It downloads, makes a 30-second vertical excerpt, credits the creator, rechecks the license and submits one upload at a time. Third-party rights and monetization are not guaranteed. Reload or stop to end future checks. Submitted jobs continue. Library rules remain available separately.

## Keyword periods and YouTube videos

In [Keywords](http://127.0.0.1:5000/#keywords), search a phrase and choose **1 hour**, **1 day**, **7 days**, **1 month** or **1 year**. Video searches use rolling windows of 1, 24, 168, 720 or 8,760 hours. YouTube returns up to 25 results per search. **Live now** shows ongoing broadcasts regardless of their start date. Select a thumbnail to watch. Some publishers restrict embedded playback, so an external YouTube link is also available.

[Google Trends](https://support.google.com/trends/answer/4365533?hl=en) shows relative interest from 0 to 100, with a separate scale for each period. Its public endpoints can change or throttle requests. TubeScope waits five minutes after a rate limit and marks older readings as cached. An exact match in the Trending Now feed can also show an approximate search threshold for that trend. This estimate covers the trend as a whole.

Use **Import counts** for measured keyword counts from a report for the selected service, market and reporting date. The template uses `Keyword,1h,1d,7d,1m,1y`. Use whole numbers or leave unknown values blank. Zero means a measured zero. The report stays in the current browser tab. **All counts** sorts the full file by any column. The app never converts rank, video views or monthly averages into hourly searches.

## My channel

[Channel insights](http://127.0.0.1:5000/#insights) shows lifetime metrics for up to 30 recent uploads using your existing YouTube connection. For channel totals, watch time, subscriber conversion, traffic sources and viewer search terms, enable the [YouTube Analytics API](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com) for your existing desktop OAuth project, then select **Connect Analytics** and approve read-only reporting for the same channel. Reports end yesterday in Pacific time. Data can be delayed or withheld. Video comparisons use up to 200 videos by views. Select **Analyze** to inspect one video. **Import Studio CSV** also works without Analytics permission.

## Download a batch and upload in order

1. In [Download](http://127.0.0.1:5000/#download), fetch a channel or playlist and choose the recordings, or select **Paste multiple links** and paste one direct video or Short URL per line. Confirm that you have permission to save and publish the footage. Check the destination and free space.
2. Each completed download is placed in its own channel and video folder. It contains the original recording, `metadata.txt`, `description.txt`, `tags.txt` and `archive.json`. The archive retains available channel details, source link, publication date, counts, chapters, technical information, license and capture time. Missing counts stay unknown. Full YouTube JSON, thumbnail, subtitles in English, Hindi or Telugu, and comments depend on your choices and provider availability. Enabling comments also enables the full JSON. Keep that file private because it can contain temporary media URLs. If the source thumbnail is unavailable, TubeScope tries to extract a preview frame.
3. **Reuse existing** checks for a readable archived copy with the same YouTube ID. Turn it off to request another copy with updated metadata or different extras. **Check folders** lists older folders with only fragments or metadata. It distinguishes IDs already present in your library and lets you review missing video links. It never deletes files.
4. Select **Batch upload** on the download results to use the finished files, or **Make Shorts** to process them first. From [Upload & schedule](http://127.0.0.1:5000/#upload), **Batch upload** also accepts multiple imported files or library selections. Reorder the list, edit each title, description, tags and format, and set publishing options. Choose **Review batch**, check the destination channel in Settings and confirm once.
5. Uploads run one at a time in the displayed order. Each video is converted only when necessary and temporary conversion files are released between uploads. Scheduling sets publication times on YouTube. Files transfer immediately. If a video fails, later items continue. Check the results, open successful YouTube links and review failed items before retrying. Ordinary videos receive a local `.tubescope-upload.json` receipt. Generated clips store the returned ID in their clip metadata. Matching files are excluded from future batches. YouTube processing continues after it accepts the upload.

## Processing queues

**Activity** shows Downloads, Shorts and Uploads separately. Each queue processes submissions in order. The Shorts worker renders one clip at a time and can fetch the next source while rendering if disk space allows. Only one remote media transfer runs at a time. Finished clips are immediately available under **Review clips**. Use **Save MP4** on any completed clip, even while another is rendering. Failures appear in Activity and later items continue. Keep the server running until the queues finish. Restarting clears pending work.

**Import videos** in the library and Shorts studio copies files from your computer into individual library folders. **Import video** on Upload & schedule also fills the upload form. Keep enough disk space for both the original and the processed files. To avoid copying an existing collection, choose **Load folder** and use one original video per subfolder.

Remote downloads use the [yt-dlp JavaScript component](https://github.com/yt-dlp/yt-dlp/wiki/EJS) installed by the requirements file. Install a supported Node.js runtime or Deno for YouTube. The app checks PATH and local nvm installations for Node. If subtitles are unavailable it can continue without them. If a stream fails it can retry with a combined stream at a lower resolution and omit optional extras. Access restrictions can still prevent a download. Use a permitted local copy in that case.

## Framing

Shorts use **9:16** and regular videos use **16:9**. Shorts studio defaults to Full HD at 1080 × 1920 or 1920 × 1080. HD uses 720 × 1280 or 1280 × 720. Upload preparation keeps matching H.264 MP4 files at their current resolution. When a file needs reframing, it fits the complete image over a blurred background at 1080 × 1920 or 1920 × 1080. The original file stays unchanged. The app checks display rotation, pixel shape and output ratio.

Choose a format explicitly in Upload & schedule, or use **Auto · by video type** to apply the library classification to each file separately. Untagged square originals default to video. Check the ratio beside each title before confirming a batch.

## Make Shorts

1. Open [Shorts studio](http://127.0.0.1:5000/#shorts) and choose **Trending**, **Latest uploads**, **My channel**, **Import videos** or **From library**. You can change the region, time window and search phrase. Trending prioritizes unseen results in this tab. Latest uploads sorts by publication time. Refresh asks YouTube for another reading, which can return the same videos. You can also choose **Make Shorts** on a finished recording in research results, the video library or a YouTube scan. Select up to ten videos you own or have permission to download, edit and publish.
2. Review the target keyword. Search results carry the search phrase. Public chart videos can match regional trends against the title and tags. A local filename is not automatically submitted for suggestions. **Find related searches** or editing the keyword uses public autocomplete services. Clips use the chosen keyword, the source title and available chapters. Review the wording for relevance.
3. Choose 15, 30, 45 or 60 seconds, one to five clips per video, and a framing mode. **Detect & track object** is the default. **Scene by scene** treats the duration as a maximum. It favors complete, non-overlapping sequences and uses timed action windows for long takes. Choose **Fixed duration** for equal-length excerpts when sufficient footage is available. **Full frame** adds a blurred background and **Center crop** stays fixed. Confirm your permissions and select **Process Shorts**. FFmpeg scores sustained motion, scene changes and pauses in separate time bands. It does not interpret speech. Short sources yield fewer or shorter clips. Remote downloads depend on availability and have a 600 MB limit per stream. When access is restricted, select your local original instead.
4. Keep the dashboard server running. **Activity** tracks progress and errors. The sidebar badge counts clips awaiting upload. Completed folders under `TubeScope Shorts` in your library contain the rendered MP4, a cover image and metadata. **Preview & edit** plays the clip and saves titles, descriptions and tags locally. Titles are upload metadata, not burned-in overlays.
5. Use **Upload** for one video or check clips in order and choose **Bulk upload**. Review the shared audience, category, notifications, visibility and optional publication schedule. Expand each title to review its metadata. Batch uploads run one at a time. Processing never publishes automatically. After a successful upload the studio records YouTube's video ID. Check Activity for errors, including any thumbnail restrictions.

### Subject tracking

Automatic tracking works on downloaded footage and eligible YouTube selections. **Smooth** favors steady camera movement. **Fast action** changes direction more quickly. Open **From library → Pick subject** to choose a start time and mark the object to follow. The white outline estimates the first crop. This overrides automatic cuts for that video and creates one clip. Choose **Use automatic cuts** to restore multiple clips.

The local OpenCV engine samples eight frames per second. It compensates for camera movement, locates motion or distinct foreground shapes against a consistent background, tracks a selected image patch, and builds a smoothed path for FFmpeg. It uses no trained model. At a scene cut the subject is chosen again. When tracking finds no reliable subject, the full frame is retained. This method cannot identify people by name, classify objects or understand the meaning of a scene. Review tricky footage when objects overlap, leave the frame or blend into the background.

## YouTube and library

- The dashboard initially reads `~/YouTube_Backups`. To choose another root, use **Video library → Load folder**. Each video needs its own subfolder. Permanent deletion skips the system Trash after confirmation. TubeScope protects folders with multiple original videos, unrecognized files, symlinks or nested directories. The compact archive retains the metrics used by the dashboard even if full YouTube JSON is disabled.
- The chart groups recorded lifetime totals by publication date. Archive counts reflect the time each video was saved. Missing metrics are excluded from totals. Dashboard multiples use the median of the displayed selection.
- Use **Settings** to verify your saved Google login or supply a Google desktop OAuth client with YouTube Data API v3 enabled. Choose *My YouTube channel* on the dashboard for up to 30 recent uploads. *Switch channel* removes the saved token locally.
- The YouTube tab uses [popular music, movie and gaming charts](https://developers.google.com/youtube/data/guides/implementation/videos#retrieve_the_most_popular_videos). Topic search checks up to 25 highly viewed matches published in the last week. Average views per hour divides recorded views by time since publication, with a minimum of one hour. Public requests can also use a YouTube API key from `tubescope.config.json` or the `YOUTUBE_API_KEY` environment variable (see *Just want trending videos?*). These requests consume API quota.
- **Upload & schedule** accepts a video folder or library selection. Review each upload before confirming. Scheduling makes the upload private until its public release. Batch order follows selection order. The browser converts local dates to UTC. Check **Activity** for results and keep the app running until uploads finish.

## Checks

Run `venv/bin/python -m unittest discover -s tests -v` and `node --test tests/*.test.cjs` for offline tests. YouTube requests and upload workers are simulated. No real channel changes are required.


### Additional upload channels and ROI

Open Settings → Add upload channel. Choose the Google account and YouTube identity that manage the destination. This uses the existing desktop OAuth client. Extra logins are private local files in .upload-accounts/ and can be disconnected in Settings. Keep that directory out of backups shared with others. The main channel remains the account for analytics and ROI drafts.

Select the destination in Upload & schedule or Batch upload. Leave the publication time blank for immediate sequential uploads. Scheduled intervals only control public release times. YouTube's upload limit stops the remaining items in the batch. Check Activity before retrying.

ROI → Add channels accepts one channel link or handle per line. The server checks up to 32 channels every 15 minutes by default after the first browser connection. Each panel separates Videos and Shorts with separate scroll positions. Under All uploads, scroll near the bottom of either tab to load older public uploads in groups of 25. Use Load older uploads or Retry if needed. Tab counts come from YouTube and can include unavailable items. A manual tab choice lasts until that channel gets a newer upload. Unconfirmed formats are labeled as estimates. In ROI drafts, × removes only a draft and the delete button permanently removes its local media and draft. Alerts require an open browser tab, and desktop alerts need browser permission. The first reading establishes a baseline. Only prepare content you have permission to reuse. Check all credits and review the destination before uploading.

Trend explorer → India trending videos loads all available pages of the YouTube India popular chart and removes duplicate video IDs. Google Trends search estimates remain separate.

Stopping ROI monitoring requires the local removal password. Its salted hash is kept in the private .roi-removal.hash file. Keep this file when moving the installation. Cancel leaves the watchlist unchanged.

To create or change the removal password, run this from the project folder and type the password when asked:

```sh
venv/bin/python -c "import getpass,os;from werkzeug.security import generate_password_hash as h;p='.roi-removal.hash';open(p,'w').write(h(getpass.getpass('Removal password: ')));os.chmod(p,0o600)"
```

## License

TubeScope is released under the [MIT License](LICENSE). You may use, copy, change and share it, including commercially, as long as you keep the license notice.

Bundled third-party files keep their own licenses: the Inter font ([SIL Open Font License](static/inter-LICENSE.txt)) and Lucide icons ([ISC License](static/lucide-LICENSE.txt)).

TubeScope is not affiliated with or endorsed by YouTube or Google. You are responsible for following YouTube's Terms of Service and for having the rights to any video you download, edit or upload.
