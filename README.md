<div align="center">

<img src="build/icon.png" width="128" alt="Homestand logo">

# Homestand

**Live TV, sports, movies and shows in one app, for Windows and Android TV.** Bring your own M3U playlist, your own add-ons, or both.

[**Download for Windows**](https://github.com/Matt-washere/homestand/releases/latest) · [**Android TV**](#on-a-tv-android-tv) · [How to use it](#how-to-use-it) · [FAQ](#faq)

<img src="docs/home.jpg" alt="Homestand's home screen with a featured film and a Continue watching row">

</div>

> [!IMPORTANT]
> **Homestand does not provide any media.** It comes with no channels, movies, shows, playlists or video sources, and can't help you find any. You bring your own M3U playlist or Xtream login from a provider you're allowed to use, and any add-ons or debrid account you choose to use. It's a player, like a web browser or VLC.

## Two ways to fill it

| | What it's for | What you need |
|---|---|---|
| **M3U or Xtream playlist** | Live TV, the guide and sports, plus movies and shows if your provider has them | A link or login from your TV provider |
| **Add-ons** | Movies, shows, anime and subtitles | `manifest.json` links. Add-ons that use a debrid service work with your own account there. |

Use one or both. A common setup is a playlist for live TV and add-ons for everything else.

## What it does

| | |
|---|---|
| <img src="docs/guide.jpg" alt="TV guide grid"> **TV guide.** Watch in the corner while you browse. Works with a mouse or just the arrow keys. | <img src="docs/sports.jpg" alt="Sports page with live scores"> **Sports.** Live scores by day and league. Click a game to see which of *your* channels probably has it. |
| <img src="docs/movies.jpg" alt="Movie posters with filters"> **Movies and TV.** Posters, with filters for genre, year and rating. | <img src="docs/show.jpg" alt="Show page with an episode list"> **Keeps your place.** Resume where you stopped, track episodes and play the next one automatically. |
| <img src="docs/player.jpg" alt="Player with the subtitle panel open"> **A proper player.** Subtitle languages, versions, timing, size and position in one panel, playback speed, and volume up to 200%. | <img src="docs/sources.jpg" alt="A film's page with a list of sources"> **Pick your source.** With add-ons, choose from every version on offer. Homestand remembers it for next time. |

Also included:

- **Only the channels you want:** everything, US only, or a typical US cable lineup with one copy of each network, plus your city's local stations
- **Add-ons, if you want them:** use them for movies and shows in place of your playlist
- **Plays the awkward stuff:** MKV, HEVC, AC3 sound, interlaced TV and adaptive streams, from 480p to 4K
- **HDR that looks right:** converted for normal screens, or sent to an HDR monitor if you turn that on
- **Subtitles, audio tracks and quality** you can switch while watching
- **Mini player,** so you can keep watching while you browse
- **A sidebar you can rearrange**
- **A home page that adapts:** it leads with what you watch most and drops what you never use
- **A Library** for titles you save, like or love, with the episode you're on
- **Backups:** your Library, history and settings in one file, by hand or saved automatically each day
- **Search that finds things early:** popular titles show up as you type ("fan" finds *Fantastic Four*), with your recent searches when the box is empty
- **English audio by default** when a file has several sound tracks
- **Trakt sync,** with your own free Trakt app: see [Multiview and Trakt](#multiview-and-trakt)
- **No ads, accounts or tracking**

## Download

1. Go to the [latest release](https://github.com/Matt-washere/homestand/releases/latest) and download `Homestand-Setup-….exe`.
2. Run it. Windows may say it "protected your PC", because the app isn't signed with a paid certificate. Click **More info**, then **Run anyway**.
3. Homestand opens by itself, and there's a shortcut on your desktop.

You need 64-bit Windows 10 or 11. Nothing else has to be installed.

## On a TV (Android TV)

> [!NOTE]
> The TV version has only been tested on the **NVIDIA Shield TV** so far. Other Android TV boxes running Android 7.1 or newer may work, but haven't been tried. Google TV streamers and Fire TV are untested.

The same app, made for a remote: a guide with the channel playing in the corner, a full-screen info bar with your recent channels, a menu on a long press of OK for favorites and hiding channels, and a player for movies and shows with subtitles, audio tracks, speed and picture fit. Press the remote's **microphone** button to search by voice, and use the button at the top right of the guide to sort channels by number, A to Z, or favorites first. The TV app also has [Multiview](#multiview-tv).

| | |
|---|---|
| <img src="docs/tv-guide.jpg" alt="The TV guide on a TV, with a channel playing in the corner"> **Live TV.** Pick a group, scroll the channels, and press OK for full screen. | <img src="docs/tv-movies.jpg" alt="Movies and TV on a TV, with a featured film and a row of posters"> **Movies & TV.** A featured title up top that changes by itself, and your add-ons' catalogs below. |
| <img src="docs/tv-sources.jpg" alt="A film's page on a TV with its sources"> **Sources.** The one you used last comes first, marked "Last used". | <img src="docs/tv-setup.jpg" alt="The Set up from your phone window with a QR code"> **Set up from your phone.** No typing long links with the remote. |

### Install it

1. On the Shield, install **Downloader** from the Google Play Store.
2. Go to **Settings → Device Preferences → Security & restrictions → Unknown sources** and turn on **Downloader**.
3. Open Downloader and enter this address:
   `https://github.com/Matt-washere/homestand/releases/latest/download/Homestand-Shield.apk`
4. Choose **Install**. Homestand appears in your apps.

To update, do the same with a newer release. Your channels, Library and settings stay.

### Set it up

The first time it opens, choose **Set up from your phone**. Scan the QR code with a phone on the same Wi-Fi, or type the address shown into any browser. Paste your playlist link or server login and any add-on links, then press **Send to TV**. The page only works while that window is open on the TV, and only with the code it shows.

You can also type everything in with the remote, and add or change playlists and add-ons later in **Settings**. Choosing add-ons this way also installs Cinemeta and OpenSubtitles, as it does on Windows.

## Multiview and Trakt

### Multiview (TV)

Watch up to four things at once: two games, a game and a movie, four channels, anything. Open **Sports** and choose **Multiview** at the top right, then add channels, games, movies or episodes. You browse Live TV, Sports or Movies & TV as usual, and whatever you'd normally play is added instead.

- **Layouts:** two side by side, one big and one small, or top and bottom; three as one big and two small, two above one, or three across; four as a grid, one big and three small, or one big and three below
- **Sound:** the stream with the gold frame is the one you hear, and the others are muted. The arrow keys move the frame, and the sound goes with it.
- **OK** opens a menu to pick what you hear, change the layout, pause, change what's playing, or leave. **Hold OK** puts the selected one full screen; hold again to go back.

Each stream is a separate connection to your provider, so your plan has to allow that many at once. Boxes play at up to 1080p, and Dolby sound is decoded so it can be turned down.

### Trakt sync

[Trakt](https://trakt.tv) keeps what you've watched, and where you stopped, the same between Homestand on your PC, Homestand on your TV, and other apps that use Trakt. It covers movies and shows from add-ons (anything with an IMDb number). Live TV isn't sent.

**Homestand doesn't come with a Trakt app of its own. You make your own, which is free and takes two minutes,** so nobody shares a key and your sync is between you and Trakt.

1. Sign in at trakt.tv and open [trakt.tv/oauth/applications/new](https://trakt.tv/oauth/applications/new).
2. Give it any name, put `urn:ietf:wg:oauth:2.0:oob` as the **Redirect URI**, and save.
3. Copy its **Client ID**. Newer Trakt apps have no Client Secret; if yours shows one, keep that too.
4. **On Windows:** go to **Settings → Profile and backup → Trakt**, paste the Client ID (and the secret, if there is one), and choose **Save**, then **Connect**.
5. **On a TV:** go to **Settings → Profile and backup → Trakt → Add from your phone**, paste the Client ID on the page that opens on your phone, and choose **Send to TV**. Then choose **Connect**.
6. Homestand shows a code. Enter it on the Trakt activation page it shows.

After that it checks Trakt when it starts and every 15 minutes, or straight away with **Sync now**. Your Trakt app's ID and sign-in stay on that device and aren't included in backups. If you build Homestand yourself, keep your Client ID out of your fork's code; enter it in Settings like anyone else.

## How to use it

<img src="docs/add-playlist.jpg" alt="The Add playlist window" width="720">

1. Click **Add playlist**.
2. Choose the type your provider gave you:
   - **Playlist link (M3U):** paste the link. If you have separate links for live TV, movies and shows, use **Add another link** and add them all.
   - **Server login (Xtream):** enter the server address, username and password.
3. Click **Save playlist**. The first load can take a minute or two with a big playlist.

If something lands in the wrong section, edit the playlist in **Settings** and change **Detect** to the right type for that link.

### Use add-ons for movies and shows

The first time you open **Movies & TV**, choose where movies and shows come from: your playlist, or add-ons you install. Live TV and sports always use your playlist. You can switch in **Settings → Movies and add-ons**.

With add-ons, you browse their catalogs, open a title and pick a source. Homestand remembers the one you chose, so resuming and the next episode carry on with the same release when it's available.

Browse has tabs for movies, TV shows and anime. Anime is picked out of the animation in your add-ons by genre and country, so an odd title may be missing or out of place.

Cinemeta (titles and artwork) and OpenSubtitles are installed to begin with. Neither provides video. To add others, paste their `manifest.json` links. Homestand doesn't include, recommend or check any add-on, so only install ones you trust.

Homestand plays direct links, which includes the ones add-ons give you through a debrid service. Sign up with the service yourself, then put your account in the add-on's own settings page before copying its link. Homestand has no torrent or Usenet engine, so sources that need one are shown but can't be played. Live channels from add-ons aren't supported.

#### Bring over a Stremio account

Go to **Settings → Movies and add-ons → Import**. You sign in on Stremio's own website with a short code, so Homestand never sees your password. It copies your library, watched episodes, where you stopped, likes and add-ons. It's a one-time copy, not a sync: nothing in your Stremio account changes, and you can run it again later. Only the main profile is copied.

### Show only your channels

Big playlists can have thousands of channels from all over the world. Click the location button in the TV guide, or go to **Settings → Playlists and channels**, then choose a lineup and type your city. The Sports page still checks every channel for games.

This is made for US playlists. City stations are found from names like `ABC (KTRK) Houston TX`, so it depends on how your provider names them.

### Keyboard shortcuts

| Key | What it does |
|---|---|
| Arrow keys and `Enter` | Move around the TV guide and pick a channel. Press `Enter` again for full screen. |
| `Space` | Play or pause |
| `←` `→` | Skip 10 seconds |
| `J` `L` | Skip 30 seconds |
| `↑` `↓` | Volume. Holding `↑` stops at 100%; press it again to go louder. |
| `M` | Mute |
| `F` | Full screen |
| `N` | Next episode |
| `C` | Subtitles on or off |
| `-` `=` | Subtitle size |
| `G` `H` | Subtitle timing, for add-on subtitles |
| `[` `]` | Playback speed |
| `Page Up` `Page Down` | Change channel |
| `Esc` | Leave full screen, or shrink the player |
| `Ctrl` + `K` | Search |
| `Ctrl` + `+` `-` `0` | Interface size |

## FAQ

**Where do I get a playlist?**
From your own TV provider. Homestand doesn't supply, sell or recommend any, so please don't open issues asking for one.

**Why do some channels say "No guide info"?**
The guide comes from your provider, and many don't cover every channel. Homestand fills in missing US channels from a free public guide; you can turn that off in **Settings → Playlists and channels**. If you have a separate XMLTV guide link, add it under **More options** when you edit the playlist.

**A channel won't play. Is it the app?**
Try another channel first. If only one fails, it's probably offline. If they all fail, check that your subscription is active and that you're not over your provider's device limit.

**Does my history sync between computers?**
Yes, if you connect your own Trakt app: see [Trakt sync](#trakt-sync). Homestand has no accounts of its own. You can also move everything with a backup file under **Settings → Profile and backup**.

**Does it work on Mac, Linux or phones?**
No. It runs on Windows and Android TV, and the Android TV version has only been tested on the NVIDIA Shield so far.

## Privacy

Your playlist and watch history stay on your PC in `%APPDATA%\Homestand`, or on the TV in the app's own storage. On the TV, logins and links aren't encrypted, but other apps can't read them. Xtream logins, playlist links and add-on links in your settings are encrypted for your Windows account. The cached channel list isn't encrypted and can contain your provider's links, so don't share that folder.

**Settings → Profile and backup** saves your Library, history, likes and settings to one file, by hand or automatically each day, and restores it on another computer. Backups can include your playlist logins and add-on links, which aren't encrypted in the file, so keep it private or leave them out.

Homestand connects to:

- **Your provider,** for your playlist, guide and streams
- **ESPN,** for scores
- **Cinemeta, Metahub and IMDb,** for posters, descriptions, genres and ratings. Cinemeta and Metahub are sent the title or IMDb number. You can turn this off in Settings.
- **IMDb's title suggestions,** for search: what you type is sent when the popular titles don't already match it.
- **Trakt,** only if you connect your own Trakt app. It's sent what you watch from add-ons, and how far you got.
- **YouTube,** only when you press Trailer. It plays in YouTube's own embedded player.
- **epgshare01,** for TV listings your provider's guide is missing. It isn't sent anything about you or your playlist. You can turn this off in Settings.
- **Add-ons you use,** which are sent the titles you open and search for. Subtitle add-ons, OpenSubtitles included, are also sent the file's name, size and fingerprint when it came from an add-on.

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```
git clone https://github.com/Matt-washere/homestand.git
cd homestand
npm install
npm start
```

Put `ffmpeg.exe` and `ffprobe.exe` from a [full FFmpeg build](https://www.gyan.dev/ffmpeg/builds/), plus any DLLs that come with them, in `vendor/ffmpeg`. Then `npm run dist` makes the installer.

`npm test` runs the tests. `npm run mock` starts a pretend provider at `127.0.0.1:8899` (username `a`, password `demo`), which is handy for trying changes without a real playlist. `node test/mock-addon.js` does the same for add-ons and prints the link to install. To play its videos, add your own sample files to `test/media`.

## Legal

Only use Homestand with content you have the right to watch. You're responsible for the playlists and add-ons you add. Homestand isn't affiliated with any add-on, TV provider, league, network or studio. Names, logos and artwork in the app and these screenshots belong to their owners.

The screenshots use a demo library of public-domain classics and Blender open movies, with invented channels.

Homestand's code is under the [MIT License](LICENSE). It includes FFmpeg and other software under their own licenses, listed in [THIRD-PARTY.md](THIRD-PARTY.md).
