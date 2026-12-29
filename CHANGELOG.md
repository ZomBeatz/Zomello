# Changelog

## 0.7.21

**Quick add fits the screen, even with long board and bucket names.**

- Fixed: on phones, a long board or bucket name no longer pushes the Quick add form off the side of the screen. Long names are shortened there.
- Fixed: on phones, Quick add's buttons fit beside each other, with "Assign to" on a line of its own.
- Fixed: on a folded iPhone Duo held sideways, the clock no longer covers a window's close button.

## 0.7.20

**On a folded iPhone Duo, the bar no longer runs into the battery and signal.**

- Fixed: on the iPhone Duo's outside screen, the bar of buttons starts below the battery and signal instead of touching them.
- Fixed: the bar lines up with the clock above it, on the outside screen and when the phone is unfolded sideways.

## 0.7.19

**The iPhone Duo gets one bar for everything, and more room for your cards.**

- **iPhone Duo, one bar in every position:** a board's views, Inbox, Search, Quick add, Menu and Back are together under the clock, or at the bottom when the phone is unfolded upright.
- **iPhone Duo, less at the top of a board:** people, the star and the board's menu sit beside its name. Labels, AI and colors are in that menu.
- **iPhone Duo, more room while you scroll:** the rows at the top slide away on the way down and come back on the way up.
- **Request forms take a picture from other apps:** on a Zomello Server, an app that sends requests to a form with Attach files on can add one picture, up to 2 MB.

## 0.7.18

**On an unfolded iPhone Duo, everything is in one bar near your thumbs.**

- **iPhone Duo, unfolded and upright:** Inbox, Search, Quick add, Back and Menu are in one see-through bar at the bottom, so they no longer cover the right side of the page.
- **More see-through buttons:** the round Back and Menu buttons in the Duo's other positions show more of what's behind them.
- Fixed: the Duo's Back button works in a Zomello Server added to the Home Screen from Safari.

## 0.7.17

**A Zomello Server added to an iPhone Duo's Home Screen gets the right layout.**

- Fixed: with a Zomello Server on the Home Screen of an iPhone Duo, turning the phone no longer mixes up the folded and unfolded layouts.
- Fixed: Back and Menu buttons show there too when the phone is unfolded and held upright.

## 0.7.16

**Zomello fits the iPhone Duo in every position, and the side menu can be smaller.**

- **iPhone Duo:** the page fits around the camera and clock, folded or open and held either way, with Back and Menu buttons within reach of your thumb. (#3)
- **A smaller side menu:** Settings > Appearance > Side menu spacing can take out space between rows, or turn Home, My Day and the rest into one row of icons.
- **A clearer narrow menu on phones and tablets:** each place keeps its name under its icon, a tap lists its boards, and boards show their initials.
- **Open pages follow a server update:** after a Zomello Server is updated, open pages and app windows refresh to the new version by themselves, never while you're typing. It works from the update after this one.
- Fixed: finished cards in a long bucket are no longer squashed.
- Fixed: the buttons at the top of a board, like Customize, are no longer cut off in smaller windows.

## 0.7.15

**Boards can have a message for everyone at the top, and features are easier to find.**

- **Board message:** put a few lines at the top of a board that everyone on it sees, like "Office closed on Friday". Anyone who can edit the board writes it from the ⋯ menu, and each person can hide it on their own device.
- **Search finds features:** type "sprint" or "timer" to go straight to that feature in Settings, even when it's switched off.
- **Tips about switched-off features:** if you use a preset, "Did you know?" on Home now and then mentions a feature it leaves off, with a button to turn it on.
- **A tidier feature list:** Settings > Features is sorted under three headings.
- Fixed: on computers, a card's due time fits its column, so AM/PM and the clear button are no longer cut off.
- Fixed: links to a section of Settings, like Notifications or Your account, go straight there the first time too.

## 0.7.14

**Updates download by themselves and go in when you quit, and you can swipe on phones.**

- **Updates go in when you quit** (the Windows installer, the AppImage and the Mac download): a new version downloads quietly and is installed when you quit Zomello, or right away with Restart now. Settings > About turns it off.
- **See what's new before updating:** the note and Settings > About show the new version's summary and its main changes.
- **Swipe on phones:** in List, swipe a card right to mark it complete or left for its menu, and swipe the month in Calendar for the next one.
- **The right file for other copies:** the .deb, .rpm and portable zip get a link straight to their own new file instead of the whole release.
- **Zomello says when it's still running:** the first time closing the window keeps it in the tray, a note says so. If a newer Zomello is installed while it runs, it offers Restart.
- **Safer releases:** before a release goes out, it checks that every update file is signed and names its version, the same check the app makes before installing.

## 0.7.13

**Zomello can update itself on computers, and List and Calendar fit phones.**

- **Updates from inside the app** (the Windows installer, the AppImage and the Mac download): when a new version is out, press Update now, then Restart to update. It works from the version after this one; the .deb, .rpm, portable zip and store copies keep the link.
- **List and Calendar on phones:** List shows each card as a row with the sort above it, and Month shows a dot for each card with the day you tap underneath.
- **A shorter press-and-hold menu** on phones: the main actions first, and the rest under More.
- **Easier to read and tap:** white text sits on a darker blue, the complete circle has a bigger tap area, and at 200% zoom the board's top bars wrap instead of running off the edge.
- **Zomello Server with Docker:** the `latest` image now changes only when a version is released. `edge` follows the newest code.
- Fixed: Go to bucket shows only when the buckets don't fit, the side menu's More button no longer covers a heading, Settings starts with Language, and the two orange swatches have different names.

## 0.7.12

**An easier card on phones, clearer text, and better support for screen readers and keyboards, from a usability review.**

- **The card on phones:** Bucket, Progress, Priority and the dates now sit right under the title, so you no longer scroll past the description to set a due date.
- **Easier to read:** helper text is a darker grey, and text on the blue buttons in dark mode is dark, so both are easier to read.
- **Screen readers name everything:** the card's boxes, checklist ticks, color swatches, the complete circles and the Settings rows now say what they are. Dragging with the keyboard (Shift+Space on the board) says which card moved and where.
- **Small phone fixes:** the filter row wraps instead of squeezing, the demo bar is shorter, the tour says where things are on a phone, Timeline opens on today, and long card names on Home show on two lines.

## 0.7.11

**Links work again in the phone app on a Zomello Server.**

- **Links open on phones** (Android, and likely iPhone and iPad): on a server's boards in the phone app, email, Discord, and links in comments and checklists did nothing. They now open in the phone's browser, mail or phone app.

## 0.7.10

**More room for your boards on phones, including dual-screen and folding phones, from your feedback on Discord.**

- **The status bar steps aside when the phone is sideways** (iPhone and Android): on phones held sideways, like the iPhone Duo whose status area is tall, Zomello hides the status bar so the empty bar at the top no longer takes room from the boards. Swipe down from the top to see it. Tablets keep it. Settings > Appearance > Status bar can always show it, always hide it, or hide it when sideways on tablets too.
- **Archive, Settings and Help in one menu** on phones, including dual-screen and folding phones held sideways: tap your name (or Settings and more) at the bottom of the side menu. Settings > Appearance > Archive, Settings and Help can keep them in one menu everywhere, or as rows everywhere.
- **Turn off what you don't use in the side menu:** Settings > Appearance > Side menu now covers Search, Home, My Day, My Tasks and Inbox too, as well as the other places in the phone app (This phone, Computer, servers), which then share one Other places row.
- **More boards fit when the phone is sideways:** the side menu's Quick add, Search, Home, My Day and My Tasks share one row of icons, the logo is smaller, and the focus timer sits beside Settings and more.
- **Top bar buttons, your way** (phones): Settings > Appearance > Top bar shows or hides Inbox, Search and Quick add, or puts them in one ⋯ menu.

## 0.7.9

**Access keys for other apps and AI helpers, and an easier photo viewer on phones.**

- **Access keys and an API** (Zomello Server): Settings > Access keys lets another app or an AI helper use the boards and buckets you pick, with separate permissions for reading, adding, changing, moving, completing, commenting, archiving and deleting cards.
- **Keys are kept on a short leash:** a key never reaches more than you can, needs your password to make or widen, can be limited to certain websites or end on a date, lists everything it does, and turns off with one click. Admins choose who can make keys.
- **Request forms take requests from other apps:** an app can read a form's questions and send requests to it as JSON, so feedback from another app lands straight on a board.
- **Photos on phones:** the picture fills the screen, the buttons sit above the phone's own so Download is easy to tap, tap the picture for full size, and swipe for the next one.

## 0.7.8

**Feature tips, servers in one window, easier phones, and fixes from your feedback.**

- **Did you know?** Home shows a short tip about a feature you may not have found yet, with Next tip and No more tips. Help has the whole list, with a filter.
- **Servers open in the main window** (desktop app): joining a Zomello Server takes the main window's place, and This computer's boards in the server's sidebar brings you back. Middle-click a server, or choose Open in its own window, to open it beside.
- **Repeating tasks no longer duplicate on a server:** completing one on two devices, one not caught up yet, made two copies of the next repeat. Now there's one.
- **Menus open on iPhone and iPad** when you press and hold, even when iOS takes the touch over. iPads with a keyboard or trackpad no longer start selecting text instead.
- **Next and previous card:** with a card open, the arrows at the top (or J and K) open the next or previous card on the board.
- **Phones:** the board's name is in the top bar (tap it to rename), long task rows wrap instead of running off the screen, and Home, Settings and Search fit small phones.
- **Pasting a public Trello board's link works again** in the desktop and phone apps (it had stopped since 0.7.2).
- **Trello templates by link:** paste a template's link from Trello's template gallery and get it as a board.
- Fixes for older iPhones (iOS 15.0 to 15.3).

## 0.7.7

**Two-step sign-in, two screens, and getting around long boards.**

- **Two-step sign-in for Zomello Server** ([#4](https://github.com/ZomBeatz/Zomello/issues/4)): turn it on in Settings > Account and signing in asks for a six-digit code from an authenticator app (Bitwarden, Aegis, 2FAS, Google Authenticator and others) after your password. Eight backup codes cover a lost phone. Admins can turn it off for someone from the Admin page, and `zomello-server turn-off-2fa <user>` does it on the server.
- **Ready for two screens** ([#3](https://github.com/ZomBeatz/Zomello/issues/3)): on a dual-screen phone like the iPhone Duo, or a foldable held open, the board stays on the first screen while an open card, other windows and the chat use the second. The menu stays slim on narrow screens, and the layout follows folding, unfolding and resizing while Zomello is open.
- **Go to bucket:** a wide board shows a button at the bottom that lists every bucket by name, one click away.
- **Settings > Appearance > Board chats:** the chat look (Roomy, Bubbles, Compact) and a link to chat notifications, in one place.

## 0.7.6

**Plan a board with AI, report bugs on Discord, and fixes from your feedback.**

- **Plan it with AI** is the first choice in **All templates** and in **Start with** on Home, and the Home button is now **Make it with AI**. Pick an idea or say what the board is for, answer a few optional questions (buckets, detail, who it's for, when, labels), and Zomello writes the text for the AI.
- **The ZomBeatz Discord in Help and Settings > About:** Join the Discord, Report a bug and Request a feature (your Zomello version and device are copied for you). Email and GitHub are still there underneath.
- **Request form…** in the board menu (Zomello Server) opens Share right at the board's form.
- **Server boards update live** when the server sits behind a proxy (like Railway): the connection checks itself and catches up if it goes quiet.
- **Opening the inbox clears its badge.** Invitations waiting for an answer stay marked.
- **New setting:** Settings > Accessibility > **Mouse wheel scrolls boards sideways**, to turn that off.
- **Dragging a board sideways** no longer jumps when the mouse leaves the board.
- **Show completed** makes room in a tall bucket, and its cards scroll.
- **Someone else's chat never switches your style.** A hidden style someone else sets off is only unlocked for you to try.
- AI text uses your own date, not UTC's.

## 0.7.5

**Ask AI, rebuilt, and moving cards between boards.**

**Ask AI** (turn on AI tools in Settings > Features)
- **One window in three steps:** pick what you want (Add cards, Update and tidy, Reorganize, Break down, Prioritize, Summarize, Plan a new board, Coding work order or Something else), copy it into any AI, then paste its answer back in the same window.
- **Easy to find:** an Ask AI button at the top of every board and in the card window, plus Ask AI on bucket, card and selection menus.
- **See every change before it happens:** each change is one line, and you can untick any of them before pressing Apply. Ctrl Z undoes it.
- **One answer can do it all:** add cards in any bucket, mark cards and checklist items done, move cards (to other boards too), replace or remove checklist items, archive cards and set cover colors.
- **The AI can change the board itself:** its name and About text, buckets (add, rename, reorder, archive), labels, how it looks, and the feature groups it needs (it can only turn them on).
- **Never let the AI set dates:** a setting that stays on, on all your devices, and leaves dates out of any answer.
- **Cards are found by title** when an AI gets an id wrong, each board remembers your last choice, and very long text gets a warning.
- **Paste an AI's answer on a board** and Ask AI opens with it, ready to apply.

**Moving and copying cards**
- **Move to board** works on all selected cards, and **Copy to board** is new, in the card menu and the bar for selected cards.
- **Ctrl C, Ctrl X and Ctrl V** copy, cut and paste cards on a computer: point at a bucket on any board and paste. Cards arrive complete, with notes and files.

## 0.7.4

**Getting ready for F-Droid.** `Zomello-fdroid-arm64.apk` is now built exactly the way F-Droid builds it, so F-Droid will be able to offer the same app with the same signature, and you can switch between the copy from F-Droid and the one from GitHub without reinstalling. Nothing else changed in this update.

## 0.7.3

**Zomello for F-Droid.** Each release now includes `Zomello-fdroid-arm64.apk`: the Android app without Google's Firebase, for F-Droid and IzzyOnDroid. It can't show notifications from a Zomello Server while the app is closed; everything else is the same. Nothing else changed in this update.

## 0.7.2

**Bug fixes for phones, plus things you asked for:** public board links, Trello links, templates that keep your rules and look.

**New**
- **Public link for a board** (Zomello Server): Share > Public link gives a read-only page anyone can open without an account. It shows the buckets and open cards, with labels, dates and checklists. People, comments and files are never shown, and search engines are asked to stay away. Turning it off stops the link; turning it on again makes a new one.
- **Import a public Trello board from its link:** paste the link in Import a board. Works in the Zomello app and on a Zomello Server.
- **Save as template… lets you choose what goes in:** the name, the cards, the bucket rules (automations) and the look (background color, what cards show, hidden card sections, priorities). It's now in the board's own menu too.
- **New bucket rule: "When a card here is marked complete, move it to…"**, with "Instead of completing", so a finished card can wait in a Review bucket.
- **Show on cards: Created by** (Customize > Show on cards; off until you turn it on).
- **Hear about cards you made** (Zomello Server): whoever makes a card follows it, so comments and changes on it reach their inbox. This includes cards made before this update. Follow on the card turns it off.
- **Opening a card marks its inbox news as read**, wherever you open it from.
- **Quick add** has a close button and Cancel. Settings > Appearance > Side menu can hide its button (N still opens it).

**Phones**
- **Share is one tap away** on a board: the button stays in the header as an icon, next to one face.
- **Back in a board's chat** closes the chat. Before, it went back to the board you were on earlier and showed that board's chat.
- **Deleting a chat message on a phone:** "Delete this message for everyone?" opened hidden behind the chat, so it only showed after leaving it. Cards opened from the chat, reporting and blocking had the same problem.
- **Typing is smooth again** in the chat and comments: the box no longer measures itself on every key press, and leaves the cursor alone while the keyboard is in the middle of a word.
- **Android: the keyboard no longer covers the box you're typing in.**
- A long server or computer name in the menu ends with "…" instead of making the menu scroll sideways.
- Android: **Scan the QR code on your computer** now uses the camera inside Zomello, without Google Play Services, so it also works on phones without Google. It reads codes on dark screens too, and Back closes it. iPhone and iPad keep Apple's scanner.

## 0.7.1

**Teams, profiles, and files you can read in place.** Also security fixes for Zomello Server: if you run one, please update.

**Read files without downloading them**
- Attached files open right inside Zomello: PDFs, Word, Excel and PowerPoint files, OpenDocument files, text, CSV, Markdown and JSON, zip files (to see what's in them), pictures, music and video. The arrow keys go through a card's files. **Open in app** and **Download** are at the top.
- Videos and music can skip ahead: servers and the desktop app send just the part that's needed.
- **Download** works everywhere, pictures included: on Android you pick where the file goes (big videos too), on iPhone and iPad it's **Save to Files**, and the desktop app puts it in Downloads. Before, the Android app couldn't download attached files at all.

**Request forms, your way** (Zomello Server)
- Ask your own questions: short answers, paragraphs, choice lists, checkboxes, dates, emails and numbers, each one required or not, in any order. An answer can fill in one of the board's fields (a question with the same name as a field does it by itself).
- Choose what every request gets: labels, a priority, people (they hear about each new request too) and a due date.
- Your color, your logo (or the board's icon), and your own words for the boxes, the button and the thank-you message. The name can be optional, or not asked at all.
- People can attach files (up to 3, 10 MB each). They're kept on the card.
- If something needs fixing, the form comes back with the answers still filled in.
- Find it all under **Share > Request form > Questions, look and new cards**.

**Wide boards on a computer**
- Drag the board's empty space sideways, or turn the mouse wheel over a bucket's name, a short bucket or the space between buckets. A long bucket still scrolls its own cards.
- Arrows at the board's edges move a screenful at a time.

**Teams, and boards for everyone** (Zomello Server)
- **Teams:** make one in **Settings > Teams** and add people. Share a board with the whole team from the board's **Share** window, with what they can do. Everyone in the team is on the board; people who join the team get its boards, and people who leave lose them. Someone you invited yourself keeps their own place. A team's managers add and remove people; anyone can make a team, and admins see them all.
- **Open to everyone:** a board's owner can open it to everyone on the server (**Share > Everyone on this server**) and pick what people who join can do. Open boards are listed on everyone's Home page under **Boards on this server**, with a **Join** button. Closing it again keeps the people already on it.
- **Invitations in the inbox:** a board invitation shows up in your inbox with **Accept** and **Decline**, and goes away once you answer (or it's cancelled). Home still lists them too.
- Someone who blocked you can't get your invitations or be added to your teams.
- An owner can only hand a board to someone already on it (admins can still give a board to anyone).

**Mentions as bubbles**
- People, cards and boards you name with `@` and `#` show as one bubble each, in chat and comments, and already while you type. Backspace or Delete next to one removes the whole name, and the cursor steps over it. Ctrl+Z brings it back.
- A chat message that names you stands out, and so does your name in it.

**Profiles** (Zomello Server)
- **Your picture:** add one in **Settings > Account**. Drag and zoom to choose what shows in the circle; it's saved small, so it takes almost no room on the server. It shows wherever your initials did. Or keep the initials and pick their color.
- **About you:** a short line others see, like what you do here.
- **Profile card:** click someone's picture or name in the chat, in a comment, in **Share** or in **Teams** to see their picture, username and line. Changes show for everyone right away.

**Saving room**
- **Big photos are made smaller** when they're attached: photos bigger than 2560 pixels are saved at that size, still sharp on any screen and often a quarter of the size or less. Other files never change. In the app it's in **Settings > Data**; on a Zomello Server, admins decide for everyone in **Admin > Storage**.
- **Files nothing uses** (Zomello Server), from deleted cards and the like, are removed 15 days after their last use, so a daily backup can still bring them back. **Admin > Storage** shows what takes how much room and the free room on the disk, and **Remove them now** doesn't wait.
- **The same file sent twice is kept once** (Zomello Server).
- **Smaller backups** (Zomello Server): daily backups but the newest are packed. `zomello-server restore <backup>` puts one back, packed or not, and keeps the database it replaces. The database also gives back the room deleted things left, by itself.

**Notifications your way**
- **Settings > Notifications** (it was Reminders) has **Basic** and **Advanced**. Basic is one choice on a Zomello Server: **Everything** (every chat message too), **What's for you** (cards given to you, mentions and replies, comments on cards you follow, requests and invitations) or **Only reminders**. What doesn't notify you still waits in the inbox.
- **Advanced** gives each kind its own choice: **Notify**, **Inbox only** or **Off** (not even in the inbox). Card reminders, focus countdowns and new versions can each be turned off too. **Quiet hours** hold notifications between two times (card reminders and the daily summary still come).
- **Each chat its own:** the bell at the top of a board's chat picks **Every message**, **Mentions and replies** or **Nothing**.
- News from other people now comes as a notification from your system when Zomello isn't in front (it was only a note inside Zomello). Clicking it in a browser opens the card or chat. While you're using Zomello, it's still a note at the bottom.
- The gear at the top of the inbox opens these settings. Jumping to a part of Settings no longer hides its title under the buttons at the top on phones.

**Notifications while Zomello is closed** (Zomello Server)
- Messages, mentions, cards given to you and the rest now arrive even while Zomello is closed, in Chrome, Edge, Firefox and Safari. The Android, iPhone and iPad apps get them in a coming update (until then, they say they can't yet). They follow your choices in **Settings > Notifications**, quiet hours included, and come in your language. Tapping one opens the card or chat.
- Turn it on or off for each device with **Also while Zomello is closed** in **Settings > Notifications**. Phones and tablets turn it on by themselves; a browser asks once, a little after you open Zomello, with a **Turn on** button.
- **Send a test notification** goes through the server too, so it shows whether everything works.
- Browsers get them straight from the server. Android, iPhone and iPad only take notifications signed by the app's maker, so those go through a small relay run by ZomBeatz Media: each notification is locked with that phone's own key, so the relay can't read it, and it keeps nothing. Admins can turn this off in **Admin > Notifications while Zomello is closed** (or with `ZOMELLO_PUSH_RELAY=off`).
- Zomello only asks your browser for permission to show notifications when you click something (turning notifications on, **Send a test notification** or **Turn on**), and says how to allow them when the browser blocks them.

**Parts of cards**
- **Hide a part from the card itself:** point at a part of the card window (Labels, Due date, Comments and so on) and click the eye by its name to hide it on every card of the board. **Undo** is right there, and **Customize > Card details window** brings it back. **Show or hide parts of cards**, under Move to board, opens that list (it's the way on phones). Only people who can change the board see these.
- **Time tracking off means off:** with it off in **Settings > Features**, a card's Time part, the time on cards and in My Tasks, and the Time tracked chart are hidden, even for cards that already have tracked time. The time is kept and comes back when it's turned on. A timer that's still running stays visible, so it can be stopped.
- **Customize > Card details window** no longer lists parts of features that are turned off.

**Fixes**
- Updated parts Zomello is built on that had security fixes: the one that cleans up notes and comments before they're shown, and the server's and desktop app's JSON and web address readers (a crafted request could crash the server).
- Calendar links (Zomello Server): line breaks or odd card ids can't add anything to the calendar file anymore.
- The key a server makes for its own HTTPS certificates is private to the server from the moment it's written.
- Zomello Server: a card can't be saved in a bucket of another board anymore (an older or broken app could do it, and the card then vanished from the board). The app gets the card as the server has it instead.
- The daily summary is all in your language now; "late" and "Open My Tasks to see them" were always in English.
- Zomello starts faster: it loads about a quarter less before it shows your boards. Settings, Admin, the file viewer, Calendar, Charts and some dialogs load the first time you open them, and the card window and chat right after Zomello starts.
- Zomello Server: the daily file check, **Admin > Storage** and calendar feeds no longer make everyone else wait while they read a big database, and the database gives back room from deleted things a few megabytes at a time instead of all at once. With 100,000 cards, the longest wait for others went from over a tenth of a second (about a second on a Raspberry Pi) to a few thousandths.
- Desktop app: clicking a notification brings Zomello to the front, also from the tray, and opens what it's about: the card of a reminder, My Tasks for the daily summary, the download page for a new version. Before, a click did nothing. (On Windows, while the notification is on screen.)

**Safer sign-ins** (Zomello Server)
- **Sign-in links:** when an admin adds someone, they get a link to send instead of a password. The person picks their own password with it. Forgot a password? An admin makes a new link (the key button on the Admin page). Links work once, for a week. Setting a password yourself is still there.
- **Where you're signed in:** **Settings > Account** lists your devices. Sign out one you don't recognise, or everywhere else at once.
- **Setup code:** making the first (admin) account on a new server needs the code the server prints when it starts, so nobody else can claim a server that's on the internet. The browser that opens on the server's own computer has it filled in.
- Wrong passwords: after 5, that account waits a minute, then longer (up to 15 minutes) if it keeps happening. A turned-off account now says so, once the password is right.
- You stay signed in while you keep using Zomello (before, it was 60 days from signing in, even if you used it every day).

**Phones**
- Switching from a server's or computer's boards to another place works (it said "not allowed by ACL").
- Attached files open in an app that can show them, and pictures show on the phone's own boards.
- The toolbar stays on one row.

**On boards**
- Dragging one of several selected cards moves them all.
- On a server, the Assign lists only offer the board's people.

**Fixed**
- **Security, Zomello Server:** a board's calendar feed could make the server fetch pages from its own network (a router's settings page, another service in the same cloud) and show them. It now only fetches calendars from the internet. If you run a server, please update.
- **Security, Zomello Server:** someone could rename themselves to another person's name and so count as them on cards assigned to that name. Names are now unique.
- **Security, Zomello Server:** someone taken off a board could still open its files if they had kept a file's address. Now they can't.
- Mentions: about one in eight people's mentions lost their notification, because the word filter starred out part of the person's code. Fixed for chat and comments.
- Mentions: after picking @Sam, typing @Samuel by hand turned its start into a mention of Sam. Names now only count whole.
- A full server disk says so plainly. Big uploads go straight to disk, and files that are too big say how big they can be.
- **Download a backup now** no longer leaves a copy on the server each time.

## 0.7.0

**The community and collaboration update.** Most of it is for boards shared on a Zomello Server. Everything extra is optional.

**Talking about work**
- **Mentions and card links:** type `@` to name someone, or `#` to link a card or board, in comments and chat. Links always show the card's current name. Someone who can't open a card sees "Private card" instead of its name.
- **Board chat** (Zomello Server): a chat beside the board, or full screen on a phone. Replies, reactions, files, editing, and linked cards you can tick off right there. Drag a card into the chat to talk about it, or turn a message into a card. The owner turns it on in **Share**. Pick the look you like: Roomy, Bubbles or Compact.
- **Inbox** (Zomello Server): mentions, replies, cards assigned to you, and news about cards you **Follow**.

**Who can do what** (Zomello Server)
- **Simple or Roles:** each board's owner picks. Simple is what you know: can edit, check off, view only. With Roles you make your own, with a name and a color, and choose what each can do, bucket by bucket.
- **Who can move cards in:** keep a bucket for certain people, like an Approved bucket. It's in the bucket's rules.

**Planning**
- **Request form** (Zomello Server): a link where people without an account can ask for something. Each request becomes a card.
- **Sprints:** plan a week or two of work, see how far along it is, and carry on what's left. Off until you turn it on in **Settings > Features**.

**Staying up to date**
- **Hear about new versions:** the Windows, Linux and Mac downloads (and a Zomello Server's admins) check GitHub once a day and tell you when a new version is out, with a link to it. Nothing about you or your boards is sent. You can turn it off when you set up Zomello, in the "New in Zomello" note, or any time in **Settings > About**. The app store copies get their updates from the store as before.

**Running a server**
- **Join links:** let people make their own account, for as many people and as long as you allow. On the Admin page.
- **Keeping it friendly:** house rules everyone agrees to once, reporting, blocking, and a word filter. Admins see reports on the Admin page.

**Fixed**
- **Privacy, Zomello Server:** moving a card from a shared board to a private one could send that card to the shared board's people while they were online. Live changes now only go to people who can see them. If you run a server, please update.
- Uploaded files open in a locked-down page, so a web page someone attaches can't run anything on your server.

## 0.6.2

**Zomello Server: sharing**
- **What people can do on a shared board:** when you invite someone, pick **Can edit**, **Check off** (comments, plus status and checklist ticks on their own cards) or **View only**. Change it any time in **Share**. The server enforces it, and a change someone isn't allowed to make goes back with a short note saying why.
- **Share at the top of the board:** the faces of everyone on a shared board, and a **Share** button for its owner, sit next to the board's name.

**Cards**
- **Activity says who did it:** on boards more than one person works on (on a server, or shared with people at home), each change in a card's Activity names who made it.

**Languages**
- **Zomello in Italian**, translated by DePealu. Zomello follows your device's language; **Settings > Appearance > Language** picks one. Look for the globe, on the welcome screen and at the top of Settings; it says "Language" in English too, whatever language Zomello is in. Each device has its own, and what you type on your boards stays as you typed it.
- **Language packs:** a language is one file of texts. **Add or translate…** next to Language saves a file with every text to fill in, and adds a finished (or half-finished) one to try. Anything not translated shows in English.

Thanks to the TCI Boards fork (kasemeyer/Zomello) for showing what a team wanted on shared boards, and to DePealu for the Italian translation.

## 0.6.1

**People in your home**
- **Give a phone to someone:** in **Settings > Phones & tablets**, each linked phone or tablet has **Whose is it?** Yours sees every board, as before. Someone else's (Sam's phone) sees only the boards shared with Sam.
- **People on this board:** in a board's menu on the computer, choose who sees it and what they can do: **Can view**, **Can check off** (comment on any card; on cards assigned to them, set the status and tick checklist items) or **Can edit**. The computer keeps only the changes each person is allowed, and their phone shows **View only** or **Check off** on boards they can't fully change.
- **Can check off** can also, if you tick them: **pick up cards nobody has**, **move their cards between buckets**, and **hand their cards to someone else**. It covers every status (Not started, In progress, Waiting, On hold, Completed).
- **Custom…** sets it all yourself: each bucket **Hidden**, **See**, **Work in** or **In charge** (also adds, removes and re-assigns there), and what they can do: status and checklists, comments, editing what cards say, adding, archiving, picking up, handing off, and which priorities they may set. Hidden buckets never reach their phone. Their phone shows **Limited**.
- **Assign them tasks:** people you add this way are in a card's **Assigned to** and the board filter. On their phone, those cards are in **My Day** and **My Tasks**, and their comments carry their name.

**Auto-assign** (a bucket rule, with Bucket automation turned on)
- **Cards that arrive with no one go to whoever has the most room.** Each card has an **Effort** (1, 2, 3, 5 or 8 points; 1 unless set), and each person a capacity on the board: how many points they can carry, and the biggest card they should get.
- **Most important first:** priority decides the order. When nobody has room, a card shows **Waiting for someone (#2)** and goes out as soon as someone does (finishing a card, a capacity going up).
- **Rebalance** (bucket menu) hands out again the cards Auto-assign gave that nobody has started. A card someone re-assigns by hand is left alone.
- It runs on the computer that holds the boards, so a card is never handed out twice.

**Priorities**
- **Each board can have its own priorities:** Customize > Priorities renames, recolors, reorders, adds and removes them, with an icon each. Every picker, filter, sort, group, chart and badge uses the board's list. Boards that don't customize keep Urgent, Important, Medium and Low.
- **A priority can color the card's edge**, and can be allowed to **go over capacity** for Auto-assign (an emergency still gets assigned).

**New boards**
- **A new board starts blank,** with one **To do** bucket, unless you pick something else.
- **Choose how a new board starts:** Home's new board box has **Start with**: blank, To do / In progress / Done, a **Shopping list** (new), a weekly plan, a project, household chores, the other ready-made boards, or one of your own templates.
- **Templates set up what cards show:** a trip, a move, an event, a shopping list and others show their checklists right on the cards, ready to tick. Saving a board as a template keeps its card display too.

**Cards**
- **Comments:** a card's notes are now **Comments**, and each one shows who wrote it (the name set in Settings > People).
- **Show on the card, for one card** (with Board looks turned on): in the card window, **On card** next to Checklist, Description, Files & links and Comments shows that part on the card on the board. Right-click a card (press and hold on a phone) > **Card display…** has every choice, over the bucket's and board's settings.
- **Pictures on cards:** a new **Pictures** choice in Card display shows a count, or small previews of a card's pictures.
- **My Day and My Tasks** say how they differ: My Day is today's plan; My Tasks is everything assigned to you, whatever the date. **dismiss** at the end hides that text.

**Phones**
- **Select several cards at once:** press **Select** on a board, then tap cards. A bar at the top shows how many are picked, with **Select all** and **Done**; the bar at the bottom changes them all at once (progress, priority, labels, dates, people, move, archive).

**Getting started**
- **There's more when you want it:** a week after starting with Simple or Standard, Home lists the feature groups that are switched off, each with **Turn on**. **Not now** puts it away for good.
- **Card display for one card** is part of Board looks, so a simpler setup doesn't show it.

**Desktop**
- **A Mac version:** one app for Apple silicon and Intel Macs, on GitHub as a `.dmg`, and in the Mac App Store once Apple approves it. The App Store copy leaves start at login and the firewall to macOS's own settings, like the Microsoft Store copy does on Windows.
- **A portable Windows copy** (`Zomello_0.6.1_x64-portable.zip`): unzip and run, nothing to install. With the **Zomello Data** folder next to the app, everything Zomello keeps stays in that folder, so it runs from a USB stick and leaves nothing behind. The same folder next to the Linux AppImage or the Mac app makes those portable too.

**Reporting problems**
- **A problem log on each device:** errors and crashes are noted in a small file that never leaves the device. **Settings > About** shows how many lines it has and can **Copy**, **Save** or **Clear** it.
- **Send feedback** adds the last few problems from the log to the email, so a bug report says what went wrong.
- **Android crash reports in Play Console** are readable now: the app bundle carries the debug symbols Google asks for.

**Fixes**
- **Make room in the side menu:** Settings > Appearance > **Side menu** can hide the Focus timer and the Archive. A running countdown still shows, and the Archive is also in Settings > Data (**Open the Archive**).
- **Zoom in Settings > Accessibility** fits narrow windows: the slider shrinks instead of pushing the percentage off the edge.
- **The side menu keeps the logo and Settings in view:** only the boards in between scroll. On Android, the bottom of the menu now stays clear of the navigation buttons.
- **New in Zomello** on a phone is a sheet from the bottom, clear of the status bar, with its buttons under your thumb. **See everything new** closes it and opens the guide, and says so if the browser can't open.
- **A new bucket stays in view** after you add it. On a phone the board moves to it.
- **Dragging on a phone:** while you hold a card, the board's buckets show as names at the top; drop on one to move the card there. Holding at the screen edge turns to the next bucket sooner, and Android phones give a small buzz when the card lifts.

**Safety**
- **Links can't start programs:** web, mail and phone links open as before, and files on your computer open, but a program, script, installer or shortcut (a link or an attached file) is only shown in its folder. Links to network shares don't open.
- **Notes are plain formatting only:** no styles, forms or buttons, so a note from someone else can't dress itself up as part of Zomello. Pictures from the web show when you click them, so opening a card doesn't tell anyone you looked.
- **A content security policy** for the app and for the pages your computer and Zomello Server send to phones: they only run Zomello's own code, and can't be shown inside another site.
- **Files from other people's phones** are off unless you turn them on (Settings > Phones & tablets): pictures, documents or anything that doesn't run, up to an amount per person, and checked for viruses with Microsoft Defender on Windows or ClamAV on Linux.
- **People's phones** only get the files and calendars of the boards shared with them, can't change a board's calendar addresses, and don't store backups on your computer. A server's page on your phone no longer sees the names of the phone's private boards.
- Updated the encryption library the phone link uses (rustls) and Zomello Server's database library (SQLite), for known security fixes.

**Behind the scenes**
- Tauri and its plugins updated to their latest fixes. DOMPurify updated for a security fix.

## 0.6.0

**Features: as simple or as full as you like**
- **Settings > Features** has three starting points, **Simple**, **Standard** and **Everything**, and eight groups you can turn on or off one by one: planning extras, linking tasks, more views, board looks, time tracking, custom fields, bucket automation and AI tools.
- **Nothing is ever deleted** by turning a group off: its buttons and menus are hidden, and cards that already use it still show it.
- **The welcome guide asks** how much to show at first. Everyone who used Zomello before keeps everything on.

**Linked tasks**
- **Tap a link badge** on a card to see everything it's linked to, grouped (part of, sub-tasks, blocked by, blocks, related), and jump to any of them. Made for phones, where you can't point at a card to see its links. The card menu has **Linked tasks…** too.
- **Blocked cards** say what they're waiting on ("Blocked by Homepage redesign"), look faded, and ask before you complete them. Completing the last card they wait on tells you which card is free to start.

**Bucket rules**
- **New cards start from a template**, keeping the title you type.
- **Cards moved or made here** can get a due date (if they have none), people, or a place on My Day.
- **When the whole checklist is ticked:** complete the card and/or move it to another bucket.
- **Tidy up:** archive completed cards after a day, a few days, a week or a month.
- **Skip bucket rules** on a card (its menu, the card itself, or several selected cards at once): moving it, ticking its checklist and Tidy up leave it alone. Handy for a reference card that lives in Done. A small icon on the card shows it's on.
- **Late cards:** cards in a bucket that go past their due date can move to another bucket and/or get a new priority, for example "Urgent".
- **Apply to the cards already here:** rules act on cards as they arrive; one click in the rules window gives the cards already in the bucket the same treatment.
- **A card's Activity says when a bucket rule made a change**, and which bucket's rule it was.
- **A small lightning icon on a bucket's header** shows it has rules. Point at it to see what they do, or click it to change them.

**Due today, at a glance**
- **"2 late" and "3 due today"** show next to the board's Filter button when cards need you. Click one to see only those cards, and again to see everything.

**Finding what's new**
- **After updating, a short note** shows the main things to try, once. **Settings > About > What's new** brings it back.

**Changing selected cards**
- **Fields** in the bar sets a custom field on every selected card at once.

**Filters**
- **Blocked** / **Not blocked**, **No labels**, **Not** a label, and filters for custom fields.

## 0.5.4

**Calendar**
- **Day, Week and Month views.** Week and Day show the hours, like Outlook: drag a card to a time to schedule it, or double-click an empty time to add one.
- **Start and end times on cards.** Next to a card's start and due dates, add a time (or leave it empty for all day).
- **Cards that run over several days show as one bar** across those days, in Month and in Week.

**My Day**
- A new page (in the menu, or press D) with what to do today on every board: what's late, what's due or scheduled today (timed things in time order), and what you added yourself. Add any card from its menu with **Add to My Day**; added cards leave My Day at midnight. **Suggestions** offers what's coming up.
- **Not finished from earlier:** tasks you added to My Day in the last week and didn't finish show at the top, with **Add all to today** or **Clear**.

**Your devices**
- **Move or copy cards to another device:** a card's menu has **Move to device** and **Copy to device**, with the boards on your computer, your phone or a Zomello Server. A selection of cards goes together.
- **Device backups:** a phone or tablet can have your computer keep a copy of its boards (Settings > Servers on the phone). After a reinstall, send it back from the computer (Settings > Phones & tablets > Device backups). Private boards can be included, locked with a password only you know.
- When your computer's boards or sections change, the phone's menu shows it right away (before, it waited until you opened one of the computer's boards).

**Adding tasks**
- **Type the date in the title:** "Dentist tomorrow 3pm", "Call Sam friday at 2:30", "Report due Oct 28". Zomello sets the date and time and shows what it found; the × keeps the words in the title instead.
- **Type a repeat in the title too:** "Water plants every monday", "Rent monthly on the 1st", "Standup daily at 9:30 until Dec 20". Turn it off in **Settings > Adding tasks**.
- **Board templates:** start a board from a weekly plan, moving house, a school term, a trip, a project, household chores, an event or a job search.
- **Save any board as a template** (its menu > **Save as template**): its buckets, labels and open cards, without dates or people. Your templates show first under **Start from a template**.
- **Share to Zomello (Android):** share a link or text from any app and pick **Add to Zomello**.

**Changing many cards at once**
- **Select cards, then change them together:** set progress, priority, labels, people or due dates (or push them all a day or a week later), move them to another bucket or board, add them to My Day or duplicate them. Ctrl click a card (or choose **Select** in its menu, which also works on phones), then click or tap more. **Shift click** selects a range, **Ctrl A** selects everything on the board, and a bucket's menu has **Select all cards**.
- **Click an empty part of the board** to clear the selection.

**Bucket rules**
- **Bucket rules…** in a bucket's menu: new cards made in a bucket can get labels and a priority, and cards moved in can get a progress (as before) and labels. For example, every card made in "Testing" gets a "From testing" label it keeps after moving on.

**More**
- **My Day widget (Android)** for your home screen.
- **Done and Snooze** on reminders on phones and tablets.
- **Resize timed cards** in the calendar's Week and Day views by dragging their bottom edge.
- **Your Zomello dates in your calendar app:** save a calendar file from any board, or (on a Zomello Server) make a private calendar link that Google Calendar, Outlook or Apple Calendar subscribe to. The calendar file for every board leaves out private boards.
- **Device backups include attached files.**
- **Send feedback** in Help and Settings > About starts an email with your version and device filled in.

**Also**
- **Zomello is open source** under the MIT license. Settings > About links to the code.
- **Fixed:** changing a setting in a bucket's menu could pick the bucket up and drag it until you let go of the mouse.
- **Reminders on phones and tablets arrive even when Zomello is closed.** The app hands each card's reminder and the daily summary to the phone ahead of time.
- Choose how many checklist items a card shows on the board (Customize > Show on cards).
- Plainer wording all over the app, and the Help link opens the guide at docs.zombeatzmedia.com.

## 0.5.3

**Share boards between your devices**
- Each phone or tablet can let your other devices connected to the same computer see and edit its boards (Settings > Servers). It's off until you turn it on.
- Mark any board **Private: only on this device** in its menu. Private boards never leave the device, and your computer's private boards don't show on your phones.

**Also**
- A privacy policy page for the app stores.

## 0.5.2

**iPhone and iPad**
- Zomello now builds for iPhone and iPad, with "This iPad" in the menu and a side menu that fits in portrait.

**Phone and tablet apps**
- Scan the QR code on your computer to connect to it. If the computer's certificate isn't installed yet, Zomello offers to open its setup page.
- Saving a board file (and exporting your data) on Android opens the Save screen, with Share afterwards.
- A new app icon that fills Android's icon shape, and Zomello's own icon on notifications.
- Moving a board from your computer's boards inside the phone app works now.
- Layout fixes: the board toolbar fits on one row, the calendar uses the full width with unscheduled tasks below it, and cards and pages use the whole screen width.
- Hints meant for a keyboard and mouse are hidden on phones, and "Desktop notifications" reads "Notifications".

## 0.5.1

**Move boards between your devices**
- In the phone app, drag a board onto another place in the menu (This phone, Computer, or a server) and choose Move or Copy. Holding a board also gives **Move to…** and **Copy to…**.
- On the computer, a phone on the same Wi-Fi shows in the sidebar. Drag your boards onto it, or drag its boards into yours.
- Boards bring their buckets, cards and attached files along.

**Copy and paste cards**
- New **Copy card** in a card's menu, and **Paste cards…** in board and bucket menus, on every device.
- Pasting keeps titles, descriptions, checklists, labels, priority, dates and people.
- A plain list from anywhere also works, one card per line. On a computer, Ctrl+V on a board does the same.

**Also new**
- An online demo to try Zomello in the browser, with nothing to install.
- Windows downloads now come as a single `.exe` installer.
- A new README with screenshots, a quick start and answers to common questions.

## 0.5.0

First public release: Zomello for Windows, Linux and Android, plus Zomello Server for Docker, Windows, Linux and macOS.
