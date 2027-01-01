# Privacy

Homestand has no accounts, ads or tracking. Back to the [README](../README.md).

## What's kept on your device

Your playlist and watch history stay on your PC in `%APPDATA%\Homestand`, or on the TV in the app's own storage. On the TV, logins and links aren't encrypted, but other apps can't read them. Xtream logins, playlist links and add-on links in your settings are encrypted for your Windows account. The cached channel list isn't encrypted and can contain your provider's links, so don't share that folder.

**Settings → Profiles and backup** saves your Library, history, likes and settings to one file, by hand or automatically each day, and restores it on another computer. **Send** copies the same things straight to another device on your own network, encrypted with a key made from the code on its screen. Nothing of it passes through the internet.

When a movie or show starts on Windows, Homestand checks that its picture really shows, by looking at a small copy of the screen until it has seen one. That copy is only in memory, is never saved or sent, and is dropped straight away. Backups can include your playlist logins and add-on links, which aren't encrypted in the file, so keep it private or leave them out.

## Everything Homestand connects to, and what it sends

- **Your provider,** for your playlist, guide and streams
- **ESPN,** for scores
- **Cinemeta, Metahub and IMDb,** for posters, descriptions, genres and ratings. Cinemeta and Metahub are sent the title or IMDb number. You can turn this off in Settings.
- **IMDb's title suggestions,** for search: what you type is sent when the popular titles don't already match it. Also when you press an actor's or director's name, to find who that is.
- **Wikidata,** only when you press an actor's or director's name, for their other movies and shows. It's sent that person's IMDb number.
- **Trakt,** only if you connect your own Trakt app. It's sent what you watch from add-ons, and how far you got. With **Same source on every device** turned on, it also keeps the file names of the sources you last played, and the watch orders you follow, on a private list.
- **Your Jellyfin or Plex server,** only if you connect one. For Plex, also plex.tv, to sign in and find where your server is.
- **YouTube,** when you press Trailer, or while you browse if you turn on trailers while browsing. Trailers play in YouTube's own embedded player. For anime it's also asked for the trailers' titles, to find a dubbed one; you can turn that off in Settings.
- **IntroDB,** for where an episode's intro, recap and credits are. It's sent the show's IMDb number, season and episode. You can turn this off in Settings.
- **AniSkip,** for the same in anime. It's sent the show's MyAnimeList number, the episode and its length. The same setting turns it off.
- **Tenrai,** for which anime episodes are filler, from MyAnimeList's data. It's sent the show's MyAnimeList number. You can turn this off in Settings.
- **GitHub, for Fribb's anime list,** which says what an anime's MyAnimeList number is. It isn't sent anything about you or the show.
- **JustWatch,** for what's on each streaming service in the US, when you open one in Movies & TV. It's sent which service, and nothing about you.
- **TVmaze and AniList,** only when you open a show's release schedule. TVmaze is sent the show's IMDb number; AniList is sent the name of an anime when no other source has its next date.
- **GitHub,** to see whether there's a newer version. It isn't sent anything about you.
- **epgshare01,** for TV listings your provider's guide is missing. It isn't sent anything about you or your playlist. You can turn this off in Settings.
- **Add-ons you use,** which are sent the titles you open and search for. Subtitle add-ons, OpenSubtitles included, are also sent the file's name, size and fingerprint when it came from an add-on.
