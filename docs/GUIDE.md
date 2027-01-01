# Homestand guide

Everything in more detail. For the short version, see the [README](../README.md).

**Setting up:** [Add a playlist](#add-a-playlist) · [Add-ons](#use-add-ons-for-movies-and-shows) · [Import from Stremio](#bring-over-a-stremio-account) · [Jellyfin and Plex](#use-your-own-jellyfin-or-plex-server) · [Choose your channels](#show-only-your-channels) · [Set up a TV](#set-up-a-tv)

**Using it:** [Features in detail](#features-in-detail) · [TV remote](#on-the-tv) · [Multiview](#multiview-windows) · [Trakt sync](#trakt-sync) · [Same source on every device](#resume-with-the-same-source-on-every-device) · [Updates](#updates) · [Keyboard shortcuts](#keyboard-shortcuts)

## Add a playlist

<img src="add-playlist.jpg" alt="The Add playlist window" width="640">

1. Click **Add playlist**.
2. Choose the type your provider gave you:
   - **Playlist link (M3U):** paste the link. If you have separate links for live TV, movies and shows, use **Add another link** and add them all.
   - **Server login (Xtream):** enter the server address, username and password.
3. Click **Save playlist**. The first load can take a minute or two with a big playlist.

If something lands in the wrong section, edit the playlist in **Settings** and change **Detect** to the right type for that link.

## Use add-ons for movies and shows

The first time you open **Movies & TV**, choose where movies and shows come from: your playlist, or add-ons you install. Live TV and sports always use your playlist. You can switch in **Settings → Movies and add-ons**.

With add-ons, you browse their catalogs, open a title and pick a source. Homestand remembers the one you chose, so resuming and the next episode carry on with the same release when it's available.

Browse has tabs for movies, TV shows and anime. Anime is picked out of the animation in your add-ons by genre and country, so an odd title may be missing or out of place.

Cinemeta (titles and artwork) and OpenSubtitles are installed to begin with. Neither provides video. To add others, paste their `manifest.json` links. Homestand doesn't include, recommend or check any add-on, so only install ones you trust.

### Choose which sources are listed, and how they look

Go to **Settings → Sources**. Until you change something there, sources look exactly the way each add-on wrote them.

<img src="sources-look.jpg" alt="Settings, Sources: which sources are listed, with a preview">

- **Which ones:** pick languages, quality, the biggest file, what goes first and what to leave out. **Leave out words** hides any source with that word in it. The end of each list says how many were left out, with a button to show them. The source you used last always stays.
- **How they look:** click a ready-made look. On a PC you can then change it: click or drag blocks into the top line or the details, type anything around them, and click a block to give it a color. This saves a copy, so the original stays.
- **Movies, TV shows and anime** follow the same setup until you give one of them its own.
- **Use this look for** lets some add-ons keep the look they come with.
- **Advanced** (PC) adds your own rules, such as moving everything with a certain word to the top.
- **Share:** **Copy code** gives a code with your choices and looks, never add-on links or keys. A friend pastes it in the same place. For a TV, open **Settings → Sources → Send a code** there and paste it on your phone.

Homestand reads all this from the text an add-on sends, so it can't show or filter by something the add-on doesn't mention. It asks the add-on for nothing extra.

Homestand plays direct links, which includes the ones add-ons give you through a debrid service. Sign up with the service yourself, then put your account in the add-on's own settings page before copying its link. Homestand has no torrent or Usenet engine, so sources that need one are shown but can't be played. Live channels from add-ons aren't supported.

### Copy a setup to another PC or TV

With Homestand set up on one device, you don't have to do it again on the next one.

1. On the new device, choose **Copy from another device** on the first screen, or go to **Settings → Profiles and backup → Show a code**.
2. On the one that's set up, go to **Settings → Profiles and backup → Send**, type the code, and choose what to copy.

Playlists, add-ons, Library, history, likes and settings go across. It adds to what's there and removes nothing, except that settings replace the other device's preferences. Trakt, Jellyfin and Plex need signing in again.

Both devices need to be on the same network, with this version or newer. When a PC is the new device, allow Homestand if Windows asks about network access. If it isn't found, compare the address in the message with the one under the code: if they differ, the two are on different networks. If they match, a VPN, a guest Wi-Fi or a security program may be blocking it.

### Bring over a Stremio account

Go to **Settings → Movies and add-ons → Import**. You sign in on Stremio's own website with a short code, so Homestand never sees your password. It copies your library, watched episodes, where you stopped, likes and add-ons. It's a one-time copy, not a sync: nothing in your Stremio account changes, and you can run it again later. Only the main profile is copied.

## Use your own Jellyfin or Plex server

In **Settings → Movies and add-ons → Your own server**, choose **Jellyfin** or **Plex**.

- **Jellyfin:** type the address you use to open it in a browser, like `192.168.1.20:8096`. Approve the code it shows with Quick Connect in Jellyfin, or sign in with your username and password. The password goes only to your server and isn't kept.
- **Plex:** go to [plex.tv/link](https://plex.tv/link), sign in, and enter the code it shows. Every server you can use is added, including ones shared with you.

Its movies and shows get rows of their own in **Movies & TV**, come up in search, and are the first source for any title it holds. Files play as they are; Homestand never asks the server to convert them. What you watch in Homestand isn't marked as watched on the server. Away from home, Plex may ask for a Plex Pass or Remote Watch Pass.

This is new, and has been tested against stand-ins rather than many real servers. If yours doesn't work, please [open an issue](https://github.com/Matt-washere/homestand/issues).

## Show only your channels

Big playlists can have thousands of channels from all over the world. Click the location button in the TV guide, or go to **Settings → Playlists and channels**, then choose a lineup and type your city. The Sports page still checks every channel for games.

This is made for US playlists. City stations are found from names like `ABC (KTRK) Houston TX`, so it depends on how your provider names them.

## Set up a TV

<img src="tv-setup.jpg" alt="The Set up from your phone window with a QR code" width="640">

The first time it opens, choose **Set up from your phone**. Scan the QR code with a phone on the same Wi-Fi, or type the address shown into any browser. Paste your playlist link or server login and any add-on links, then press **Send to TV**. The page only works while that window is open on the TV, and only with the code it shows.

You can also type everything in with the remote, and add or change playlists and add-ons later in **Settings**. Choosing add-ons this way also installs Cinemeta and OpenSubtitles, as it does on Windows.

## Features in detail

### Movies and shows

- **Watch in order:** search for something like Star Wars, Dune or Marvel, and a card opens a list of how to watch all of it, films and shows, in story or release order. It ticks off what you've watched, you can skip any of it, and it can stay in your Library, under **Watch orders**. There are 40 of these lists
- **Tries another source by itself:** when an add-on's source won't open, Homestand goes on to a similar one, up to twice
- **Streaming services:** a row in Movies & TV opens Netflix, Disney+, Max and six more, each with what's new and popular there
- **Continue watching** keeps the shows you're caught up on, grayed out until the next episode. When one comes out, the show moves to the front with a +1
- **Upcoming shows:** new seasons, and episodes more than a week away, wait in a row of their own so Continue watching stays short
- **Trailers while you browse,** if you want them: rest on a featured title, or open a movie or show, and its trailer starts behind it. **Focus trailer** hides everything else, and Mute or Unmute is beside it. For anime, a dubbed trailer comes first when there is one. Off to begin with; **Settings → Player** turns it on, muted or with sound, and sets the volume
- **Search that finds things early:** popular titles show up as you type ("fan" finds *Fantastic Four*), with your recent searches when the box is empty
- **A Library** for titles you save, like or love, with the episode you're on. Finished ones move to **Watched** by themselves, and a show comes back the day before a new season starts

### Player

- **Skip intro and Skip recap** on episodes, from chapters in the file or IntroDB's free community timings. Press `S`, or OK on a TV.
  Homestand also learns a show's theme song by its sound, the way Plex and Jellyfin do: it recognises the theme in each episode and skips exactly to its end for your copy. The first time you play a show from an add-on, it quietly fetches the start of two other episodes to learn the theme, usually in time for the one you're watching. It uses small copies that are ready to play, waits while your video is loading, and does it once for each show (**Settings → Player** turns it off). For other shows it learns as you watch, from the second or third episode on. The sound never leaves your PC or TV. If the online times are a little late for your copy, press Skip intro when the intro really starts and Homestand remembers the difference for that show.
- **Filler labels for anime,** so you can see which episodes to skip. Anime also gets Skip intro, ending and recap from AniSkip
- **Subtitles, audio tracks and quality** you can switch while watching. Subtitles can start on, off, or only when the sound is in another language, so anime in Japanese gets them and a dub doesn't
- **Fit, crop or stretch** the picture, remembered for each show. Black bars that are part of an old show's video are left out too.
- **HDR that looks right:** converted for normal screens, or sent to an HDR monitor if you turn that on
- **Preview pictures** (Windows): point at the position bar to see that moment, for add-on sources and downloads
- **A small window on top of everything** (Windows): press `Shift` + `I` or the pop-out button and Homestand shrinks to just the video, above your other apps
- **Downloads** (Windows): **⋮ → Download this video** while watching. Find it under **Library → Downloaded** (shown once you have one), where it plays without a connection, with its subtitles and your place in it.
- **Two at once** (Windows): press `I` or the picture-in-picture button while watching, then pick a channel, game, movie or episode. It plays in a small window you can drag, resize from any corner, hear instead, or swap with the big picture. It's a second connection to your provider, like a Multiview picture.

### Live TV

- **Pause and rewind live TV** (Windows): the last 30 minutes of the channel you're watching are kept on your PC, and deleted when you change the channel or stop. HD takes 1 to 2 GB; **Settings → Player** turns it off
- **Only the channels you want:** everything, US only, or a typical US cable lineup with one copy of each network, plus your city's local stations

## On the TV

The same app, made for a remote: a guide with the channel playing in the corner, a full-screen info bar with your recent channels, a menu on a long press of OK for favorites and hiding channels, and a player for movies and shows with subtitles, audio tracks, speed and picture fit. Press the remote's **microphone** button to search by voice, and use the button at the top right of the guide to sort channels by number, A to Z, or favorites first. The TV app also has [Multiview](#multiview-tv).

Hold OK on a program that hasn't started, or on a game on the Sports page, for a **reminder**: a minute before the start, Homestand offers to switch to it. Reminders go off while Homestand is open. Films and episodes also switch the TV to their **frame rate** when that stops judder, such as 24 fps films on a 60 Hz TV; turn it off under **Settings → Player**.

The controls go away by themselves a few seconds after your last press. **Back** puts them away sooner, and a second press leaves the video.

## Multiview (Windows)

Watch up to four games, channels, movies or episodes at once. Open **Sports** and click **Multiview** at the top right, then **Add from** Sports, TV Guide, Channels or Movies & TV. Whatever you'd normally play is added instead. Press **Esc** to go back to the list without adding anything. Choose a layout, then **Watch**.

- **Sound:** click a picture to hear it. The gold frame shows which one you hear, and the others are muted. You can also use the arrow keys or **1** to **4**. The mouse wheel, **-** and **=** change the volume, and **M** mutes.
- **One big:** double-click a picture (or press **Enter**) to fill the window with it. Do it again to see them all.
- **The bar** shows when you move the mouse. Use it to pick what you hear, switch layouts (or press **L**), pause all (**Space**), go full screen (**F**), **Change** what's in it, or **Exit**. Point at a picture and choose **Replace** to swap just that one while the others keep playing, or **×** to take it away. **Esc** goes back to the list.

Each picture is a separate connection to your provider. When your provider's server says how many your plan allows (shown in **Settings → Playlists**), Multiview warns you before you go over. If the provider refuses one, that picture says so and isn't asked for again. Add-on sources don't count toward that limit. To keep four at once light, pictures up to 1080p are shown as they come. Anything that has to be converted is made 720p, interlaced channels are shown at their normal frame rate, and every picture gets stereo sound.

## Multiview (TV)

Watch up to four things at once: two games, a game and a movie, four channels, anything. Open **Sports** and choose **Multiview** at the top right, then add channels, games, movies or episodes. You browse Live TV, Sports or Movies & TV as usual, and whatever you'd normally play is added instead.

- **Layouts:** two side by side, one big and one small, or top and bottom; three as one big and two small, two above one, or three across; four as a grid, one big and three small, or one big and three below
- **Sound:** the stream with the gold frame is the one you hear, and the others are muted. The arrow keys move the frame, and the sound goes with it.
- **OK** opens a menu to pick what you hear, change the layout, pause, change what's playing, or leave. **Hold OK** puts the selected one full screen; hold again to go back.

Each stream is a separate connection to your provider, so your plan has to allow that many at once. Boxes play at up to 1080p, and Dolby sound is decoded so it can be turned down.

## Trakt sync

[Trakt](https://trakt.tv) keeps what you've watched, and where you stopped, the same between Homestand on your PC, Homestand on your TV, and other apps that use Trakt. It covers movies and shows from add-ons (anything with an IMDb number). Live TV isn't sent.

**Homestand doesn't come with a Trakt app of its own. You make your own, which is free and takes two minutes,** so nobody shares a key and your sync is between you and Trakt.

1. Sign in at trakt.tv and open [trakt.tv/oauth/applications/new](https://trakt.tv/oauth/applications/new).
2. Give it any name, put `urn:ietf:wg:oauth:2.0:oob` as the **Redirect URI**, and save.
3. Copy its **Client ID**. Newer Trakt apps have no Client Secret; if yours shows one, keep that too.
4. **On Windows:** go to **Settings → Profiles and backup → Trakt**, paste the Client ID (and the secret, if there is one), and choose **Save**, then **Connect**.
5. **On a TV:** go to **Settings → Profiles and backup → Trakt → Add from your phone**, paste the Client ID on the page that opens on your phone, and choose **Send to TV**. Then choose **Connect**.
6. Homestand shows a code. Enter it on the Trakt activation page it shows.

After that it checks Trakt when it starts and every 15 minutes, or straight away with **Sync now**. Your Trakt app's ID and sign-in stay on that device and aren't included in backups. If you build Homestand yourself, keep your Client ID out of your fork's code; enter it in Settings like anyone else.

### Resume with the same source on every device

Start a movie on your TV, and **Resume** on your PC can play the very same file, without choosing a source again. It's off until you turn it on:

1. Connect Trakt on each device, with the same Trakt account (the steps above).
2. On one of them, go to **Settings → Profiles and backup → Trakt** and turn on **Same source on every device**.
3. Open Homestand on the others. They join in by themselves.

Trakt has no place for this, so Homestand makes one private list in your Trakt account, called **Homestand**, and writes the file name and add-on of the last source for your 40 most recent titles in its description. It never writes links, keys or passwords. The list counts toward the number of lists your Trakt account can have. Both devices need an add-on that offers that file; if none does, you choose a source as usual. To stop, turn the setting off on every device, then delete the list on Trakt.

## Updates

**Windows:** Homestand tells you when there's a newer version, and updates itself when you choose **Update now**. You can also look with **Settings → About → Check for updates**, which lists everything you would get. **Offer new versions**, in the same place, turns the offers off. Versions before 1.7.0 can't do this, so update those once by hand.

**Android TV:** Homestand tells you when there's a newer version and offers to install it, or look any time with **Settings → About → Check for updates**. **Offer new versions**, in the same place, turns the offers off. The first time, Android asks you to allow it: choose **Settings** and turn on **Homestand**. Your channels, Library and settings stay. Versions before 1.16 can't do this, so update those once with the steps above.

## Keyboard shortcuts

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
