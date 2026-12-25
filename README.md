<div align="center">

<img src="build/icon.png" width="128" alt="Homestand logo">

# Homestand

**Live TV, sports, movies and shows in one app, for Windows and Android TV.** Bring your own M3U playlist, your own add-ons, or both.

[**Download for Windows**](https://github.com/Matt-washere/homestand/releases/latest) · [**Android TV**](#on-a-tv-android-tv) · [What's new](https://github.com/Matt-washere/homestand/releases) · [How to use it](#how-to-use-it) · [FAQ](#faq)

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
| <img src="docs/schedule.jpg" alt="A show's release schedule, with the next episode at the top"> **Release schedule.** See when the next episodes of a show or anime come out, with a countdown to the next one. | <img src="docs/multiview.jpg" alt="Four videos playing at once"> **Multiview.** Up to four games, channels, movies or shows at once. Click one to hear it. |
| <img src="docs/rewind.jpg" alt="A live channel, rewound"> **Rewind live TV.** Pause a channel or go back, up to 30 minutes. | <img src="docs/pip.jpg" alt="A film with a second video in a small window"> **Picture in picture.** Keep the game in a corner while you watch something else. |

Also included:

- **Only the channels you want:** everything, US only, or a typical US cable lineup with one copy of each network, plus your city's local stations
- **Add-ons, if you want them:** use them for movies and shows in place of your playlist
- **Watch in order:** search for something like Star Wars, Dune or Marvel, and a card opens a list of how to watch all of it, films and shows, in story or release order. It ticks off what you've watched, you can skip any of it, and it can stay in your Library, under **Watch orders**. There are 40 of these lists
- **Profiles:** everyone who watches gets their own Library, history, likes and Trakt. Add one in **Settings → Profiles and backup**
- **Your own Jellyfin or Plex server:** see [Use your own server](#use-your-own-jellyfin-or-plex-server)
- **Tries another source by itself:** when an add-on's source won't open, Homestand goes on to a similar one, up to twice
- **Preview pictures** (Windows): point at the position bar to see that moment, for add-on sources and downloads
- **Plays the awkward stuff:** MKV, HEVC, AC3 sound, interlaced TV and adaptive streams, from 480p to 4K
- **HDR that looks right:** converted for normal screens, or sent to an HDR monitor if you turn that on
- **Subtitles, audio tracks and quality** you can switch while watching. Subtitles can start on, off, or only when the sound is in another language, so anime in Japanese gets them and a dub doesn't
- **Skip intro and Skip recap** on episodes, from chapters in the file or IntroDB's free community timings. Press `S`, or OK on a TV.
  Homestand also learns a show's theme song by its sound, the way Plex and Jellyfin do: it recognises the theme in each episode and skips exactly to its end for your copy. The first time you play a show from an add-on, it quietly fetches the start of two other episodes to learn the theme, usually in time for the one you're watching. It uses small copies that are ready to play, waits while your video is loading, and does it once for each show (**Settings → Player** turns it off). For other shows it learns as you watch, from the second or third episode on. The sound never leaves your PC or TV. If the online times are a little late for your copy, press Skip intro when the intro really starts and Homestand remembers the difference for that show.
- **Continue watching** keeps the shows you're caught up on, grayed out until the next episode. When one comes out, the show moves to the front with a +1
- **Upcoming shows:** new seasons, and episodes more than a week away, wait in a row of their own so Continue watching stays short
- **More like it:** press a genre, an actor or a director on a title's page to see the other movies and shows
- **Release schedule** on the page of every show that's still going: the next episodes by month, with air times where they're known
- **Trailers while you browse,** if you want them: rest on a featured title, or open a movie or show, and its trailer starts behind it. **Focus trailer** hides everything else, and Mute or Unmute is beside it. For anime, a dubbed trailer comes first when there is one. Off to begin with; **Settings → Player** turns it on, muted or with sound, and sets the volume
- **Mini player,** so you can keep watching while you browse
- **Multiview:** up to four games, channels, movies or shows at once, one heard and the rest muted: see [Multiview (Windows)](#multiview-windows)
- **A small window on top of everything** (Windows): press `Shift` + `I` or the pop-out button and Homestand shrinks to just the video, above your other apps
- **Downloads** (Windows): **⋮ → Download this video** while watching. Find it under **Library → Downloaded** (shown once you have one), where it plays without a connection, with its subtitles and your place in it.
- **Pause and rewind live TV** (Windows): the last 30 minutes of the channel you're watching are kept on your PC, and deleted when you change the channel or stop. HD takes 1 to 2 GB; **Settings → Player** turns it off
- **Casting** (Windows): send a movie, show or channel to a Chromecast, Google TV or Shield on the same network
- **Fit, crop or stretch** the picture, remembered for each show. Black bars that are part of an old show's video are left out too.
- **Two at once** (Windows): press `I` or the picture-in-picture button while watching, then pick a channel, game, movie or episode. It plays in a small window you can drag, resize from any corner, hear instead, or swap with the big picture. It's a second connection to your provider, like a Multiview picture.
- **A sidebar you can rearrange**
- **A home page that adapts:** it leads with what you watch most and drops what you never use
- **A Library** for titles you save, like or love, with the episode you're on. Finished ones move to **Watched** by themselves, and a show comes back the day before a new season starts
- **Backups:** your Library, history and settings in one file, by hand or saved automatically each day
- **Search that finds things early:** popular titles show up as you type ("fan" finds *Fantastic Four*), with your recent searches when the box is empty
- **English audio by default** when a file has several sound tracks
- **Trakt sync,** with your own free Trakt app: see [Multiview and Trakt](#multiview-and-trakt)
- **No ads, accounts or tracking**

**Coming later:**

- **Record live TV:** pick a game or program in the guide, and find the recording in your Library

<img src="docs/continue.jpg" alt="The Continue watching row, with two new episodes of one show and another grayed out until its next one" width="720">

*Continue watching: two new episodes of one show, and another waiting for its next one.*

<img src="docs/watched.jpg" alt="The Library's Watched section, with finished films" width="720">

*Finished titles move to Watched in the Library.*

<img src="docs/downloads.jpg" alt="The Library's Downloaded section" width="720">

*Downloaded movies, in the Library on Windows.*

## Download

1. Go to the [latest release](https://github.com/Matt-washere/homestand/releases/latest) and download `Homestand-Setup-….exe`.
2. Run it. Windows may say it "protected your PC", because the app isn't signed with a paid certificate. Click **More info**, then **Run anyway**.
3. Homestand opens by itself, and there's a shortcut on your desktop.

Homestand tells you when there's a newer version, and updates itself when you choose **Update now**. You can also look with **Settings → About → Check for updates**, which lists everything you would get. **Offer new versions**, in the same place, turns the offers off. Versions before 1.7.0 can't do this, so update those once by hand.

You need 64-bit Windows 10 or 11. Nothing else has to be installed.

## On a TV (Android TV)

> [!NOTE]
> The TV version has only been tested on the **NVIDIA Shield TV** so far. Other Android TV boxes running Android 7.1 or newer may work, but haven't been tried. Google TV streamers and Fire TV are untested.

The same app, made for a remote: a guide with the channel playing in the corner, a full-screen info bar with your recent channels, a menu on a long press of OK for favorites and hiding channels, and a player for movies and shows with subtitles, audio tracks, speed and picture fit. Press the remote's **microphone** button to search by voice, and use the button at the top right of the guide to sort channels by number, A to Z, or favorites first. The TV app also has [Multiview](#multiview-tv).

Hold OK on a program that hasn't started, or on a game on the Sports page, for a **reminder**: a minute before the start, Homestand offers to switch to it. Reminders go off while Homestand is open. Films and episodes also switch the TV to their **frame rate** when that stops judder, such as 24 fps films on a 60 Hz TV; turn it off under **Settings → Player**.

| | |
|---|---|
| <img src="docs/tv-guide.jpg" alt="The TV guide on a TV, with a channel playing in the corner"> **Live TV.** Pick a group, scroll the channels, and press OK for full screen. | <img src="docs/tv-movies.jpg" alt="Movies and TV on a TV, with a featured film and a row of posters"> **Movies & TV.** A featured title up top that changes by itself, and your add-ons' catalogs below. |
| <img src="docs/tv-sources.jpg" alt="A film's page on a TV with its sources"> **Sources.** The one you used last comes first, marked "Last used". | <img src="docs/tv-setup.jpg" alt="The Set up from your phone window with a QR code"> **Set up from your phone.** No typing long links with the remote. |
| <img src="docs/tv-schedule.jpg" alt="The release schedule on a TV"> **Release schedule.** When the next episodes come out, beside the show's page. | <img src="docs/tv-library.jpg" alt="The Library on a TV"> **Library.** What you've saved, with filters for shows and movies. |

### Install it

1. On the Shield, install **Downloader** from the Google Play Store.
2. Go to **Settings → Device Preferences → Security & restrictions → Unknown sources** and turn on **Downloader**.
3. Open Downloader and enter this address:
   `https://github.com/Matt-washere/homestand/releases/latest/download/Homestand-Shield.apk`
4. Choose **Install**. Homestand appears in your apps.

Homestand tells you when there's a newer version and offers to install it, or look any time with **Settings → About → Check for updates**. **Offer new versions**, in the same place, turns the offers off. The first time, Android asks you to allow it: choose **Settings** and turn on **Homestand**. Your channels, Library and settings stay. Versions before 1.16 can't do this, so update those once with the steps above.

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

### Multiview (Windows)

The same idea on your PC: up to four games, channels, movies or episodes at once. Open **Sports** and click **Multiview** at the top right, then **Add from** Sports, TV Guide, Channels or Movies & TV. Whatever you'd normally play is added instead. Press **Esc** to go back to the list without adding anything. Choose a layout, then **Watch**.

- **Sound:** click a picture to hear it. The gold frame shows which one you hear, and the others are muted. You can also use the arrow keys or **1** to **4**. The mouse wheel, **-** and **=** change the volume, and **M** mutes.
- **One big:** double-click a picture (or press **Enter**) to fill the window with it. Do it again to see them all.
- **The bar** shows when you move the mouse. Use it to pick what you hear, switch layouts (or press **L**), pause all (**Space**), go full screen (**F**), **Change** what's in it, or **Exit**. Point at a picture and choose **Replace** to swap just that one while the others keep playing, or **×** to take it away. **Esc** goes back to the list.

Each picture is a separate connection to your provider. When your provider's server says how many your plan allows (shown in **Settings → Playlists**), Multiview warns you before you go over. If the provider refuses one, that picture says so and isn't asked for again. Add-on sources don't count toward that limit. To keep four at once light, pictures up to 1080p are shown as they come. Anything that has to be converted is made 720p, interlaced channels are shown at their normal frame rate, and every picture gets stereo sound.

### Trakt sync

[Trakt](https://trakt.tv) keeps what you've watched, and where you stopped, the same between Homestand on your PC, Homestand on your TV, and other apps that use Trakt. It covers movies and shows from add-ons (anything with an IMDb number). Live TV isn't sent.

**Homestand doesn't come with a Trakt app of its own. You make your own, which is free and takes two minutes,** so nobody shares a key and your sync is between you and Trakt.

1. Sign in at trakt.tv and open [trakt.tv/oauth/applications/new](https://trakt.tv/oauth/applications/new).
2. Give it any name, put `urn:ietf:wg:oauth:2.0:oob` as the **Redirect URI**, and save.
3. Copy its **Client ID**. Newer Trakt apps have no Client Secret; if yours shows one, keep that too.
4. **On Windows:** go to **Settings → Profiles and backup → Trakt**, paste the Client ID (and the secret, if there is one), and choose **Save**, then **Connect**.
5. **On a TV:** go to **Settings → Profiles and backup → Trakt → Add from your phone**, paste the Client ID on the page that opens on your phone, and choose **Send to TV**. Then choose **Connect**.
6. Homestand shows a code. Enter it on the Trakt activation page it shows.

After that it checks Trakt when it starts and every 15 minutes, or straight away with **Sync now**. Your Trakt app's ID and sign-in stay on that device and aren't included in backups. If you build Homestand yourself, keep your Client ID out of your fork's code; enter it in Settings like anyone else.

#### Resume with the same source on every device

Start a movie on your TV, and **Resume** on your PC can play the very same file, without choosing a source again. It's off until you turn it on:

1. Connect Trakt on each device, with the same Trakt account (the steps above).
2. On one of them, go to **Settings → Profiles and backup → Trakt** and turn on **Same source on every device**.
3. Open Homestand on the others. They join in by themselves.

Trakt has no place for this, so Homestand makes one private list in your Trakt account, called **Homestand**, and writes the file name and add-on of the last source for your 40 most recent titles in its description. It never writes links, keys or passwords. The list counts toward the number of lists your Trakt account can have. Both devices need an add-on that offers that file; if none does, you choose a source as usual. To stop, turn the setting off on every device, then delete the list on Trakt.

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

### Use your own Jellyfin or Plex server

In **Settings → Movies and add-ons → Your own server**, choose **Jellyfin** or **Plex**.

- **Jellyfin:** type the address you use to open it in a browser, like `192.168.1.20:8096`. Approve the code it shows with Quick Connect in Jellyfin, or sign in with your username and password. The password goes only to your server and isn't kept.
- **Plex:** go to [plex.tv/link](https://plex.tv/link), sign in, and enter the code it shows. Every server you can use is added, including ones shared with you.

Its movies and shows get rows of their own in **Movies & TV**, come up in search, and are the first source for any title it holds. Files play as they are; Homestand never asks the server to convert them. What you watch in Homestand isn't marked as watched on the server. Away from home, Plex may ask for a Plex Pass or Remote Watch Pass.

This is new, and has been tested against stand-ins rather than many real servers. If yours doesn't work, please [open an issue](https://github.com/Matt-washere/homestand/issues).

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
| `Z` | Fit, crop or stretch the picture |
| `I` | Picture in picture: a second video inside Homestand |
| `Shift` + `I` | Small window on top of other apps |
| `N` | Next episode |
| `S` | Skip intro or recap, while the button shows |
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
Yes, if you connect your own Trakt app: see [Trakt sync](#trakt-sync). Homestand has no accounts of its own. You can also move everything with a backup file under **Settings → Profiles and backup**.

**Does it work on Mac, Linux or phones?**
No. It runs on Windows and Android TV, and the Android TV version has only been tested on the NVIDIA Shield so far.

## Privacy

Your playlist and watch history stay on your PC in `%APPDATA%\Homestand`, or on the TV in the app's own storage. On the TV, logins and links aren't encrypted, but other apps can't read them. Xtream logins, playlist links and add-on links in your settings are encrypted for your Windows account. The cached channel list isn't encrypted and can contain your provider's links, so don't share that folder.

**Settings → Profiles and backup** saves your Library, history, likes and settings to one file, by hand or automatically each day, and restores it on another computer. Backups can include your playlist logins and add-on links, which aren't encrypted in the file, so keep it private or leave them out.

Homestand connects to:

- **Your provider,** for your playlist, guide and streams
- **ESPN,** for scores
- **Cinemeta, Metahub and IMDb,** for posters, descriptions, genres and ratings. Cinemeta and Metahub are sent the title or IMDb number. You can turn this off in Settings.
- **IMDb's title suggestions,** for search: what you type is sent when the popular titles don't already match it. Also when you press an actor's or director's name, to find who that is.
- **Wikidata,** only when you press an actor's or director's name, for their other movies and shows. It's sent that person's IMDb number.
- **Trakt,** only if you connect your own Trakt app. It's sent what you watch from add-ons, and how far you got. With **Same source on every device** turned on, it also keeps the file names of the sources you last played, and the watch orders you follow, on a private list.
- **Your Jellyfin or Plex server,** only if you connect one. For Plex, also plex.tv, to sign in and find where your server is.
- **YouTube,** when you press Trailer, or while you browse if you turn on **Play trailers while browsing**. Trailers play in YouTube's own embedded player. For anime it's also asked for the trailers' titles, to find a dubbed one; you can turn that off in Settings.
- **IntroDB,** for where an episode's intro, recap and credits are. It's sent the show's IMDb number, season and episode. You can turn this off in Settings.
- **TVmaze and AniList,** only when you open a show's release schedule. TVmaze is sent the show's IMDb number; AniList is sent the name of an anime when no other source has its next date.
- **GitHub,** to see whether there's a newer version. It isn't sent anything about you.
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
