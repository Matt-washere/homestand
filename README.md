<div align="center">

<img src="build/icon.png" width="112" alt="Homestand logo">

# Homestand

**Live TV, sports, movies, shows and anime in one free app.**<br>
For Windows and Android TV. Bring your own playlist, your own add-ons, or both.

[**Download for Windows**](https://github.com/Matt-washere/homestand/releases/latest) &nbsp;·&nbsp; [**Get it on Android TV**](#on-a-tv-android-tv) &nbsp;·&nbsp; [Guide](docs/GUIDE.md) &nbsp;·&nbsp; [What's new](https://github.com/Matt-washere/homestand/releases) &nbsp;·&nbsp; [FAQ](#faq)

<img src="docs/home.jpg" alt="Homestand's home screen, with a film to resume and a Continue watching row">

</div>

> [!IMPORTANT]
> **Homestand is a player. It doesn't come with anything to watch,** and can't help you find any. You add a playlist from a provider you're allowed to use, and any add-ons you choose.

## Movies and shows

| | |
|---|---|
| <img src="docs/show.jpg" alt="A show's page with its episodes at the side"> | <img src="docs/sources.jpg" alt="A film's page with a list of sources"> |

- **Continue watching** remembers your place, and tells you when a new episode is out
- **Pick your source,** and Homestand remembers it. If one won't open, it tries another
- **List sources your way:** filter by language, quality or size, and choose or make a look for them
- **Works with debrid,** through add-ons that support it and your own account
- **Your own Jellyfin or Plex server** works too
- **Release schedules** with a countdown to the next episode
- **Watch orders** for Star Wars, Marvel, Dune and 37 more
- **More from** any genre, actor or director
- **Trailers while you browse,** if you want them
- **Streaming services:** see what's new on Netflix, Disney+, Max and more

## Anime

- **Its own tab,** next to Movies and TV Shows
- **Filler and recap episodes are marked,** so you can skip them
- **Skip intro, ending and recap,** with timings made for anime
- **Subtitles when you need them:** on for Japanese audio, off for a dub
- **Dubbed trailers first,** when there is one

## Live TV and sports

| | |
|---|---|
| <img src="docs/guide.jpg" alt="The TV guide, with a channel playing in the corner"> | <img src="docs/sports.jpg" alt="The Sports page with live scores"> |

- **TV guide** with your channel playing in the corner
- **Live scores.** Click a game to see which of your channels probably has it
- **Only the channels you want:** all, US only, or a cable lineup with your local stations
- **Pause and rewind** live TV, up to 30 minutes
- **Reminders** before a game or program starts

## The player

| | |
|---|---|
| <img src="docs/preview.jpg" alt="The player with a preview picture above the position bar"> | <img src="docs/player.jpg" alt="The player with the subtitle panel open"> |

- **Skip intro and recap,** and the next episode plays by itself
- **Subtitles your way:** language, timing, size and position in one panel
- **Preview pictures** on the position bar
- **Smooth and light on Windows:** movies and shows play with [mpv](https://mpv.io), so even big 4K films skip quickly and use little memory
- **Plays nearly everything,** up to 4K, with HDR that looks right on any screen
- **Audio tracks, quality, speed,** picture fit, and volume up to 200%
- **Sleep timer,** and **night sound** that evens out loud and quiet parts

## Watch more than one thing

| | |
|---|---|
| <img src="docs/multiview.jpg" alt="Four videos playing at once"> | <img src="docs/pip.jpg" alt="A film with a channel in a small window"> |

- **Multiview:** up to four games, channels, movies or shows at once
- **Picture in picture:** keep the game in a corner of your movie
- **A small window** that stays on top of your other apps

## Your library

| | |
|---|---|
| <img src="docs/library.jpg" alt="The Library with saved films and shows"> | <img src="docs/schedule.jpg" alt="A show's release schedule"> |

- **Save, like or love** titles. Finished ones move to Watched by themselves
- **Profiles,** so everyone gets their own history and Library
- **Trakt sync** between your PC, your TV and other apps
- **The same source on every device,** when you carry on somewhere else
- **Import from Stremio:** library, watched episodes and add-ons
- **Backups** in one file, by hand or every day

## On your TV

| | |
|---|---|
| <img src="docs/tv-movies.jpg" alt="Movies and TV on a TV"> | <img src="docs/tv-player.jpg" alt="The player on a TV"> |
| <img src="docs/tv-guide.jpg" alt="The guide on a TV, with a channel in the corner"> | <img src="docs/tv-show.jpg" alt="A show's page on a TV"> |

The same app, made for a remote. Set it up from your phone, so there's no typing long links.

<details>
<summary><b>More pictures</b></summary>

| | |
|---|---|
| <img src="docs/movies.jpg" alt="Movies and TV on Windows"> Movies & TV | <img src="docs/continue.jpg" alt="Continue watching, with two new episodes of a show"> Two new episodes in Continue watching |
| <img src="docs/rewind.jpg" alt="A live channel, rewound"> Rewinding live TV | <img src="docs/watched.jpg" alt="Finished films under Watched"> Watched |
| <img src="docs/downloads.jpg" alt="Downloaded films"> Downloads | <img src="docs/settings.jpg" alt="Settings"> Settings |
| <img src="docs/tv-sources.jpg" alt="Sources on a TV"> Sources on a TV | <img src="docs/tv-schedule.jpg" alt="The release schedule on a TV"> Release schedule on a TV |
| <img src="docs/tv-library.jpg" alt="The Library on a TV"> Library on a TV | <img src="docs/tv-setup.jpg" alt="Set up from your phone"> Set up from your phone |

</details>

## Windows or TV?

Nearly everything works on both. These are the differences:

| | Windows | Android TV |
|---|:---:|:---:|
| Pause and rewind live TV | ✓ | |
| Downloads to watch offline | ✓ | |
| Picture in picture, and a small window on top | ✓ | |
| Casting to a Chromecast, Google TV or Shield | ✓ | |
| Preview pictures on the position bar | ✓ | |
| Reminders for games and programs | | ✓ |
| Voice search with the remote | | ✓ |
| Matches the TV to a film's frame rate | | ✓ |

**Coming later:** recording live TV.

## Get Homestand

### On Windows

1. Download **Homestand-Setup** from the [latest release](https://github.com/Matt-washere/homestand/releases/latest).
2. Run it. If Windows says it "protected your PC", click **More info**, then **Run anyway**. The app isn't signed with a paid certificate.

You need 64-bit Windows 10 or 11.

### On a TV (Android TV)

1. Install **Downloader** from the Google Play Store.
2. In **Settings → Device Preferences → Security & restrictions → Unknown sources**, turn on **Downloader**.
3. Open Downloader and enter this address:
   ```
   https://github.com/Matt-washere/homestand/releases/latest/download/Homestand-Shield.apk
   ```
4. Choose **Install**.

Made for the **NVIDIA Shield TV**. Other Android TV boxes with Android 7.1 or newer may work, but few have been tried.

Homestand tells you when there's a new version, and updates when you say so.

## Getting started

1. **Add your playlist** for live TV: an M3U link, or an Xtream server login.
2. **Open Movies & TV** and choose where movies and shows come from: your playlist, or add-ons.
3. **Using add-ons?** Paste their `manifest.json` links in **Settings → Movies and add-ons**.

On a TV, choose **Set up from your phone** and do all of it there.

**More help in the [guide](docs/GUIDE.md):**
[Add-ons](docs/GUIDE.md#use-add-ons-for-movies-and-shows) ·
[Import from Stremio](docs/GUIDE.md#bring-over-a-stremio-account) ·
<a name="use-your-own-jellyfin-or-plex-server"></a>[Jellyfin and Plex](docs/GUIDE.md#use-your-own-jellyfin-or-plex-server) ·
[Choose your channels](docs/GUIDE.md#show-only-your-channels) ·
[Multiview](docs/GUIDE.md#multiview-windows) ·
<a name="trakt-sync"></a>[Trakt](docs/GUIDE.md#trakt-sync) ·
<a name="resume-with-the-same-source-on-every-device"></a>[Same source on every device](docs/GUIDE.md#resume-with-the-same-source-on-every-device) ·
[Keyboard shortcuts](docs/GUIDE.md#keyboard-shortcuts)

## FAQ

<details>
<summary><b>Where do I get a playlist?</b></summary>

From your own TV provider. Homestand doesn't supply, sell or recommend any, so please don't open issues asking for one.
</details>

<details>
<summary><b>Why do some channels say "No guide info"?</b></summary>

The guide comes from your provider, and many don't cover every channel. Homestand fills in missing US channels from a free public guide, which you can turn off in **Settings → Playlists and channels**. If you have your own XMLTV link, add it under **More options** when you edit the playlist.
</details>

<details>
<summary><b>A channel won't play. Is it the app?</b></summary>

Try another channel. If only one fails, it's probably offline. If they all fail, check that your subscription is active and that you're not over your provider's device limit.
</details>

<details>
<summary><b>Does my history sync between devices?</b></summary>

Yes, if you [connect Trakt](docs/GUIDE.md#trakt-sync), which is free. You can also move everything with a backup file, under **Settings → Profiles and backup**.
</details>

<details>
<summary><b>Does it work on Mac, Linux, phones or Fire TV?</b></summary>

Not on Mac, Linux or phones. Fire TV and Google TV streamers haven't been tested.
</details>

## Privacy

No ads, no accounts, no tracking. Your playlist, history and settings stay on your device. [See everything Homestand connects to, and what it sends.](docs/PRIVACY.md)

## Build it yourself

<details>
<summary><b>Steps and tests</b></summary>

You need [Node.js](https://nodejs.org) 22 or newer.

```
git clone https://github.com/Matt-washere/homestand.git
cd homestand
npm install
npm start
```

Put `ffmpeg.exe` and `ffprobe.exe` from a [full FFmpeg build](https://www.gyan.dev/ffmpeg/builds/), plus any DLLs that come with them, in `vendor/ffmpeg`, and `mpv.exe` from an [mpv build](https://github.com/shinchiro/mpv-winbuild-cmake/releases) in `vendor/mpv`. Then `npm run dist` makes the installer.

`npm test` runs the tests. `npm run mock` starts a pretend provider at `127.0.0.1:8899` (username `a`, password `demo`), which is handy for trying changes without a real playlist. `node test/mock-addon.js` does the same for add-ons and prints the link to install. To play its videos, add your own sample files to `test/media`.

</details>

## Legal

Only use Homestand with content you have the right to watch. You're responsible for the playlists and add-ons you add. Homestand isn't affiliated with any add-on, TV provider, streaming service, league, network or studio. Names, logos and artwork in the app and these pictures belong to their owners.

The pictures use a demo library of classic films and shows and Blender open movies, with invented channels.

Homestand's code is under the [MIT License](LICENSE). It includes FFmpeg, mpv and other software under their own licenses, listed in [THIRD-PARTY.md](THIRD-PARTY.md).
