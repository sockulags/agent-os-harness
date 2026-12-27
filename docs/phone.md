# Harness on your phone

Your computer runs Harness and does all the work. The phone shows the same app as a web app on
the Home Screen. There is no App Store app of ours, and no cloud service of ours. Your threads
stay on the computer. Only notifications, if you turn them on, pass through a push service.

## Set up once

1. Install [Tailscale](https://tailscale.com/download) on the computer and on the phone, and sign
   in to the same account on both. It connects them privately from any network.
2. In Harness, open **Settings → Phone** and choose **Turn on phone access**. If Tailscale has to
   allow HTTPS first, the page links to where you do that. Harness then continues by itself.
3. Choose **Show QR code**, scan it with the phone's camera and open the link in Safari.
4. Tap **Share**, then **Add to Home Screen**. Open Harness from there and tap **Connect**.

If the Home Screen app says **Pair this phone** or the code has expired, show a new code on
the computer. Tap **Scan QR code** inside Harness, allow camera access, scan and tap **Connect**.
The camera reads the code on the phone. Only codes for this Harness address work.

Use the Home Screen app when you travel. Safari may forget a browser tab's pairing after a week
without use, and pairing again needs a code from the computer.

Try it once with the phone's Wi-Fi off before you travel.

While phone access is on, Harness starts when you sign in to Windows, stays in the tray when you
close the window and keeps the computer from going to sleep by itself. Closing a laptop's lid or
choosing Sleep still puts it to sleep.

## Notifications

The phone can tell you when a thread needs an answer, hits a problem, finishes or has been quiet
for long, also while the app is closed.

1. Open Harness from the Home Screen. On an iPhone or iPad this needs iOS 16.4 or later, and a
   browser tab cannot do it.
2. Open **Settings → Notifications**, tap **Turn on notifications** and allow them.

In a project, the agent's own message about a finished thread is the one you get. Questions and
problems come from the thread itself, and its question also shows in the project's chat.

Each phone has its own switch. If you said no to the phone's question, allow Harness in the phone's
own settings first. Tap a notification to open its thread.

- The phone gets the same news as the computer. Turning notifications off under
  **Settings → General** turns them off for phones too.
- The computer stays quiet while its Harness window is in front, but the phone does not. You may
  have left home with that window open.
- While the app is open on the phone, the computer sends that phone nothing. When you put the app
  away, news from the last moments may come up to 30 seconds late. If one arrives as you open the
  app, it shows without a sound, because iOS requires that each one shows.
- A phone that is off or offline gets them when it is back, for up to a day.
- The computer must be on and online, and Harness must be running with phone access on. The phone
  needs the internet but not Tailscale until you open the thread.

### What others can see

The browser maker's push service carries the notifications: Apple's for Safari, Google's for Chrome
and Android, Mozilla's for Firefox and Microsoft's for Edge. It sees your computer's internet
address, which phone a message is for, that it was sent and when. It cannot read the message, which
is encrypted for your phone, and each message has the same length. Inside are only the thread's
title, what happened and which thread to open, never your messages, replies or code. A title can come
from your first message, and the phone may show it on the lock screen.

## Before you travel

Windows may restart by itself to install updates. Harness then starts only after someone signs in
to Windows, so the phone cannot connect until then. Prepare both of these and try them once:

- Pause Windows Update for the days you are away, under **Settings → Windows Update**.
- Turn on Remote Desktop, which needs Windows Pro, and **Run unattended** in the Tailscale menu
  on the computer. Tailscale then connects before anyone signs in. Signing in with a Remote
  Desktop app over Tailscale starts Harness.

## Update the computer from the phone

1. Ask an agent to make the change and open a pull request. When you want it, ask the agent to
   merge it and make a release as described in [Releasing Harness](releasing.md).
2. In **Settings → General** on the phone, check for updates when the release is published. The
   computer downloads it and checks its signature.
3. Choose **Restart**. Harness refuses while a thread is working, so let it finish or stop it. The
   phone says it is reconnecting and loads the new version when the computer is back. If the old
   version comes back, the phone says that the update was not installed.

A release that cannot start also ends phone access, because the app is the server. Sign in with
Remote Desktop and install the last good version from the releases page.

## Security

- The server listens on `127.0.0.1`. `tailscale serve` gives it an HTTPS address inside your
  tailnet. Harness never uses Tailscale Funnel and refuses requests that come through it.
- The QR code works once and for ten minutes. The phone then holds a key in a cookie that
  scripts cannot read and a second key in the web app's storage. Commands need both. The computer
  keeps only their hashes, in `~/.harness/remote.json`.
- The same file holds the key that signs notifications and each phone's push address. Someone who
  copies it could send your phones false notifications, but not get into Harness. Only the public
  half of the key goes to the phone. Removing a phone, or turning its notifications off, removes its
  address. So does the push service when it says that the address has ended.
- A phone names the address that the computer sends notifications to. Harness accepts only the
  push services of Apple, Google, Mozilla and Microsoft, over HTTPS, and follows no redirects.
- Browsers send the cookie to every HTTPS port on the same computer name. Another service you
  publish there could use it to read files and events from open threads, but not to run commands.
- Everyone your tailnet's rules allow can open the pairing page. Without a code it does nothing.
- A paired phone can do everything you can do in Harness, including starting agents with full
  access. If you lose it, remove it under **Settings → Phone** and from your tailnet. Removing it
  does not undo what it already did, so also check running threads, schedules and the phone list.
- Only the computer's settings can turn phone access on, show a code or remove a phone.
- The address stays in Tailscale while Harness is closed. Turn phone access off to take it back.

The computer's name in the tailnet appears in public certificate logs when Tailscale makes the
HTTPS certificate. Rename the computer in Tailscale first if the name is private.

## What the phone does not do

You cannot answer a question from a notification. In Think aloud you type or use the phone's own dictation, since the
microphone button works only on the computer. Opening files in their folder, separate result windows and the
computer's folder dialog stay on the computer. So do exporting and importing a backup.

## Another HTTPS proxy

Set `address` in `~/.harness/remote.json` to the HTTPS address of your own proxy and restart
Harness. It then leaves Tailscale alone. `port` changes the local port from 47817. The proxy must
keep the `Host` header and must not make Harness public.
