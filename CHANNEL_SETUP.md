# TubeScope channel setup and removal

Use this guide on the computer running TubeScope. YouTube creates the channel. Google Cloud supplies the app credentials. TubeScope saves your sign-in and lets you choose where to upload.

**Already see your channel under Additional upload channels?** Go directly to [Choose an upload channel](#5-choose-an-upload-channel). You can upload to it even if the main account says **Not connected**.

| What you want to do | Where to start |
| --- | --- |
| Create a new YouTube channel | [1. Create the channel](#1-create-the-channel) |
| Get a Desktop OAuth JSON file | [2. Set up Google Cloud](#2-set-up-google-cloud) |
| Connect TubeScope for the first time | [3. Connect the main channel](#3-connect-the-main-channel) |
| Add another upload destination while keeping your main login | [4. Add an upload channel](#4-add-an-upload-channel) |
| Change the destination for one video or a batch | [5. Choose an upload channel](#5-choose-an-upload-channel) |
| Disconnect a channel or replace the main account | [6. Remove or replace a channel](#6-remove-or-replace-a-channel) |
| Fix sign-in or upload problems | [7. Troubleshooting](#7-troubleshooting) |

## 1. Create the channel

Skip this section if the channel already exists.

1. Open [YouTube](https://www.youtube.com/) in Firefox or Chrome. Sign in with the Google account that will own the channel.
2. Choose the path that matches your account.
   - **First personal channel** — Open your profile picture → **Settings** → **Account** → **Add or manage your channel(s)** → **Create a channel**.
   - **Another channel or a business name** — Open the [YouTube channel list](https://www.youtube.com/channel_switcher) and choose **Create a new channel**. You can use the same Google account for multiple channels.
3. Choose a profile picture, channel name and available @handle. Select **Create channel** and complete any verification YouTube requests.
4. Open [YouTube Studio](https://studio.youtube.com/). Check the profile picture and channel name. Record the @handle and which Google account owns it.
5. If you only need to watch someone else's public uploads, use **ROI · Channels → Add channels** in TubeScope. Monitoring a channel gives no upload permission.

See [YouTube’s channel creation instructions](https://support.google.com/youtube/answer/1646861?hl=en).

## 2. Set up Google Cloud

**One OAuth client can connect multiple channels.** The Desktop OAuth JSON identifies TubeScope. Signing in to Google selects the YouTube channel. A plain API key cannot authorize uploads.

If the main client is already configured, you can reuse it. For a project in Testing, add the new Google account as a test user in the **same project** as that client, then skip to [section 4](#4-add-an-upload-channel). Only create a separate client if you want to manage that connection separately.

### Select the project and enable YouTube

1. Open [Google Cloud Console](https://console.cloud.google.com/) with an account that can manage the project.
2. Click the project selector at the top. Select your existing project or choose **New project**, give it a name and click **Create**. Select the newly created project.
3. Note its **Project ID**. Check the selected project when moving between Cloud pages, especially if you have several Gmail accounts open.
4. Open [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com). Click **Enable**. If the status is **Enabled** or you see **Disable API**, leave it enabled.
5. Optional for main-channel reporting only — enable [YouTube Analytics API](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com) and later use **Settings → Connect Analytics** in TubeScope.

### Configure consent and test users

1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview). If the project already has an OAuth configuration, go to **Audience**.
2. For a new configuration, click **Get started**. Enter an app name such as TubeScope and your support email.
3. Choose **External** for personal Gmail accounts. Enter your contact email, review the terms and complete **Create**.
4. Open [Audience](https://console.cloud.google.com/auth/audience). If the publishing status is **Testing**, scroll to **Test users → Add users**.
5. Enter the Google email you will sign in with to manage the channel. For a Brand Account, use its managing Google login. Click **Save** and verify the address appears in the list.
6. Under **Data access**, use **Add or remove scopes** if needed to declare the two permissions TubeScope requests for uploads. Select `youtube.readonly` and `youtube.upload`, then update and save. Review both permissions during Google sign-in.

Google Cloud’s **Publish app** setting concerns OAuth access. Video visibility is a separate choice in TubeScope. See [Google’s consent setup guide](https://developers.google.com/workspace/guides/configure-oauth-consent).

### Create and download the secret JSON

1. Open [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients) in the selected project.
2. Click **Create client** or **Create OAuth client**.
3. Set **Application type** to **Desktop app**. Give it a recognizable name such as TubeScope Desktop.
4. Click **Create**, then **Download JSON** immediately. Save the file in a private folder. Its name usually begins with `client_secret_` and ends in `.json`.
5. If you closed the dialog, check the client details for a download option. If the secret is unavailable, create a new Desktop client and save its JSON at creation. Keep any working client until you verify the replacement.

See [Google’s Desktop client instructions](https://developers.google.com/workspace/guides/create-credentials#desktop-app). Keep the JSON, saved sign-in tokens and authorization links private. Never paste them into chat, screenshots or a public repository.

## 3. Connect the main channel

The main account supplies channel monitoring, analytics and the destination for ROI drafts. Additional channels are available for ordinary single and batch uploads.

1. Open [TubeScope Settings](http://127.0.0.1:5000/#settings). If the page is unavailable, open a terminal on the TubeScope computer and run the following commands. Keep the terminal open while using the app.

   ```bash
   cd /path/to/TubeScope
   ./TubeScope.sh
   ```

2. If **Login saved** appears, click **Verify channel** and check the channel name. To keep that account and add another, go to [section 4](#4-add-an-upload-channel).
3. For first-time setup, scroll down to **Google desktop OAuth client**. If no client is configured, use **Browse** to choose your Desktop JSON and click **Save client**. Saving here replaces the app’s main client configuration.
4. At the top, click **Connect YouTube**. Choose the Google account, then the correct YouTube or Brand Account when prompted. Review the permissions and grant both if you agree.
5. Return to Settings and click **Verify channel**. Confirm the displayed name before uploading.

## 4. Add an upload channel

For example, to keep your personal channel as the main account and add a brand channel such as *MyBrand* for uploads, leave **Switch channel** and the lower **Save client** control alone.

1. Open [Settings](http://127.0.0.1:5000/#settings) in a desktop browser. Find **Additional upload channels**.
2. Use the **first** file picker, labeled **Desktop OAuth JSON (optional)**.
   - **Reuse the main client** — Leave the picker blank. Check that the main project allows the new account.
   - **Use a separate project** — Click **Browse** and select that project’s downloaded Desktop JSON.
3. Click **Add upload channel**. Google opens in the same tab. Keep TubeScope running and finish within 15 minutes in that browser.
4. Choose the Google login for the new channel. If Google lists more than one YouTube identity, choose the intended channel. Check the app and account before granting both YouTube permissions.
5. Wait for TubeScope to show **Channel connected** and the channel name. Check that the name appears under **Additional upload channels** with a **Disconnect** button.
6. Click **Upload & schedule**. Select the destination again in the upload form. Adding a channel leaves the main account unchanged.

## 5. Choose an upload channel

1. Open [Upload & schedule](http://127.0.0.1:5000/#upload). For a first test, choose a short video you own and set visibility to **Private**.
2. For one video, choose the library item and use **Publishing → Upload channel**. For multiple files, open **Batch upload**, add videos, arrange them in order, and select **Upload channel** inside the batch editor.
3. Choose the exact destination, such as **MyBrand**. The form can default to **Main YouTube channel**. A batch uses one destination for all its videos.
4. Check each title, description, tags, format, category, audience, notification setting and visibility.
5. For immediate uploads, leave the schedule empty. The queue processes one video at a time. For scheduled public releases, set a future time and the interval between releases.
6. Click **Review upload** or **Review batch**. Read the **Upload to** line. If it says **Main YouTube channel**, verify the main account in Settings before confirming. If the destination is wrong, go back.
7. Confirm only when ready. Check [Activity](http://127.0.0.1:5000/#activity) for the result and verify the video and visibility in **YouTube Studio → Content** on the intended channel.

ROI drafts stay tied to the account that prepared them. If you need another destination, connect it as the main channel and prepare the draft again. Keep required credits and publish only material you have permission to use.

## 6. Remove or replace a channel

**Disconnecting in TubeScope leaves the YouTube channel and published videos intact.** Wait for active and queued uploads to finish. Close any open upload review before changing accounts.

### Remove one additional upload channel

1. Go to **Settings → Additional upload channels**.
2. Find the exact channel name. Click **Disconnect** beside it and confirm.
3. Reopen **Upload & schedule** and verify that the name is gone from the dropdown.
4. To add a replacement, follow [section 4](#4-add-an-upload-channel). To reconnect the old channel later, repeat that sign-in.

### Remove or replace the main channel

1. Open **Settings → Verify channel** to confirm which login you are clearing.
2. Choose **Switch channel → Clear saved login**. This removes the local main token and resets the main channel monitor. Additional upload logins stay separate.
3. To leave the main account disconnected, stop here. Its status should read **Not connected**.
4. To replace it, reuse the current client or choose a replacement JSON in the lower **Google desktop OAuth client → Save client** section. Keep a private copy of the original JSON if you plan to switch back.
5. Click **Connect YouTube**, sign in to the new account, then **Verify channel**. Recheck Analytics and automatic backup preferences.
6. If the channel was already listed as an additional destination, it still has a separate saved login. You can disconnect that extra entry after verifying the main account.

### Revoke Google access or stop monitoring

- To revoke access at Google too, open [Google Account connections](https://myaccount.google.com/connections) using the relevant login. Select the correct OAuth app, review the affected access and remove it. Other connections using that same Google grant may require sign-in again.
- To stop watching a public channel, use **ROI · Channels → ×** on its panel and confirm. This only changes the watchlist.

## 7. Troubleshooting

| What you see | What to do |
| --- | --- |
| Settings won’t open | Start TubeScope using section 3. Use the browser on the same computer. |
| Add upload channel still asks for a popup | Refresh Settings with **Ctrl + Shift + R**. Select the file again. Additional-channel sign-in should open in the same tab. |
| Google says access denied | Confirm the test email is listed under **Audience** in the project that issued the selected JSON. Check which Google account you chose. |
| Google says redirect URI mismatch | Confirm you downloaded a **Desktop app** client. Start again from the local Settings link in this guide. |
| Sign-in expired or browser changed | Start again and complete consent in the same browser with cookies enabled. Avoid launching several sign-ins at once. |
| Signed in, but no channel appears | Check the selected identity in YouTube Studio. If necessary, create the channel first or sign in with its owner account. |
| The main account says Not connected but an additional channel is listed | Select that channel explicitly in the upload dropdown. Connect the main account separately for analytics and monitoring. |
| Login stops working after a week | External projects in Testing commonly receive [seven-day refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration) for YouTube permissions. Reconnect the affected channel. |
| YouTube reports `uploadLimitExceeded` | Stop retries and wait for YouTube to allow uploads again. Changing the schedule or client secret does not reset the channel’s limit. |
| A public upload stays private | Check the video in Studio and review [YouTube’s upload API restrictions](https://developers.google.com/youtube/v3/docs/videos/insert) for new, unaudited API projects. |

**Final check** — Verify the channel name in Settings, the destination in the confirmation screen, and the video in the correct YouTube Studio account.
