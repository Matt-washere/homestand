<div align="center">

<img src="build/icon.png" width="128" alt="Homestand logo">

# Homestand

**Your playlist, on your PC.** Live TV, a full guide, sports, movies and shows in one Windows app.

[**Download for Windows**](https://github.com/Matt-washere/homestand/releases/latest) · [How to use it](#how-to-use-it) · [FAQ](#faq)

<img src="docs/home.jpg" alt="Homestand's home screen with a featured film and a Continue watching row">

</div>

> [!IMPORTANT]
> **Homestand does not provide any media.** It comes with no channels, movies, shows, playlists or links, and can't help you find any. You bring your own M3U playlist or Xtream login from a provider you're allowed to use. It's a player, like a web browser or VLC.

## What it does

| | |
|---|---|
| <img src="docs/guide.jpg" alt="TV guide grid"> **TV guide.** Watch in the corner while you browse. Works with a mouse or just the arrow keys. | <img src="docs/sports.jpg" alt="Sports page with live scores"> **Sports.** Live scores by day and league. Click a game to see which of *your* channels probably has it. |
| <img src="docs/movies.jpg" alt="Movie posters with filters"> **Movies and TV.** Posters, with filters for genre, year and rating. | <img src="docs/show.jpg" alt="Show page with an episode list"> **Keeps your place.** Resume where you stopped, track episodes and play the next one automatically. |

Also included:

- **Only the channels you want:** everything, US only, or a typical US cable lineup with one copy of each network, plus your city's local stations
- **Plays the awkward stuff:** MKV, HEVC, AC3 sound, interlaced TV and adaptive streams, from 480p to 4K
- **HDR that looks right:** converted for normal screens, or sent to an HDR monitor if you turn that on
- **Subtitles, audio tracks and quality** you can switch while watching
- **Mini player,** so you can keep watching while you browse
- **A sidebar you can rearrange**
- **No ads, accounts or tracking**

## Download

1. Go to the [latest release](https://github.com/Matt-washere/homestand/releases/latest) and download `Homestand-Setup-….exe`.
2. Run it. Windows may say it "protected your PC", because the app isn't signed with a paid certificate. Click **More info**, then **Run anyway**.
3. Homestand opens by itself, and there's a shortcut on your desktop.

You need 64-bit Windows 10 or 11. Nothing else has to be installed.

## How to use it

<img src="docs/add-playlist.jpg" alt="The Add playlist window" width="720">

1. Click **Add playlist**.
2. Choose the type your provider gave you:
   - **Playlist link (M3U):** paste the link. If you have separate links for live TV, movies and shows, use **Add another link** and add them all.
   - **Server login (Xtream):** enter the server address, username and password.
3. Click **Save playlist**. The first load can take a minute or two with a big playlist.

If something lands in the wrong section, edit the playlist in **Settings** and change **Detect** to the right type for that link.

### Show only your channels

Big playlists can have thousands of channels from all over the world. Click the location button in the TV guide, or go to **Settings → My channels**, then choose a lineup and type your city. The Sports page still checks every channel for games.

This is made for US playlists. City stations are found from names like `ABC (KTRK) Houston TX`, so it depends on how your provider names them.

### Keyboard shortcuts

| Key | What it does |
|---|---|
| Arrow keys and `Enter` | Move around the TV guide and pick a channel. Press `Enter` again for full screen. |
| `Space` | Play or pause |
| `←` `→` | Skip 10 seconds |
| `J` `L` | Skip 30 seconds |
| `↑` `↓` | Volume |
| `M` | Mute |
| `F` | Full screen |
| `N` | Next episode |
| `Page Up` `Page Down` | Change channel |
| `Esc` | Leave full screen, or shrink the player |
| `Ctrl` + `K` | Search |

## FAQ

**Where do I get a playlist?**
From your own TV provider. Homestand doesn't supply, sell or recommend any, so please don't open issues asking for one.

**Why do some channels say "No guide info"?**
The guide comes from your provider, and many don't cover every channel. If you have a separate XMLTV guide link, add it under **More options** when you edit the playlist.

**A channel won't play. Is it the app?**
Try another channel first. If only one fails, it's probably offline. If they all fail, check that your subscription is active and that you're not over your provider's device limit.

**Does it work on Mac, Linux or phones?**
No, only Windows.

## Privacy

Your playlist and watch history stay on your PC in `%APPDATA%\Homestand`. Xtream logins and playlist links in your settings are encrypted for your Windows account. The cached channel list isn't encrypted and can contain your provider's links, so don't share that folder.

Homestand connects to:

- **Your provider,** for your playlist, guide and streams
- **ESPN,** for scores
- **Cinemeta, Metahub and IMDb,** for posters, descriptions, genres and ratings. Cinemeta and Metahub are sent the title or IMDb number. You can turn this off in Settings.

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```
git clone https://github.com/Matt-washere/homestand.git
cd homestand
npm install
npm start
```

Put `ffmpeg.exe` and `ffprobe.exe` from a [full FFmpeg build](https://www.gyan.dev/ffmpeg/builds/), plus any DLLs that come with them, in `vendor/ffmpeg`. Then `npm run dist` makes the installer.

`npm test` runs the tests. `npm run mock` starts a pretend provider at `127.0.0.1:8899` (username `a`, password `demo`), which is handy for trying changes without a real playlist. To play its videos, add your own sample files to `test/media`.

## Legal

Only use Homestand with content you have the right to watch. You're responsible for the playlists you add. Homestand isn't affiliated with any TV provider, league, network or studio. Names, logos and artwork in the app and these screenshots belong to their owners.

The screenshots use a demo library of public-domain classics and Blender open movies, with invented channels.

Homestand's code is under the [MIT License](LICENSE). It includes FFmpeg and other software under their own licenses, listed in [THIRD-PARTY.md](THIRD-PARTY.md).
