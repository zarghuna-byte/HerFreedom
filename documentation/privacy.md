# Privacy

What SheRoute stores, for how long, and what others can see. The app tells its visitors the most important parts of this on the page **Settings & Privacy**, and in short on the first page. The access log and the advice for people who run SheRoute stand only here. When you change what is stored, change all three.

This is about everyone who uses SheRoute, with or without an account.

## What SheRoute stores

| What | Details | How long |
|---|---|---|
| Your account | Your name, your email address, if route history is on, and if you are a moderator. The password itself is not stored, only a value that the server uses to check it | Until you delete the account |
| Your sign-in | One cookie in the browser. The server keeps a check value of it, and no name of your device and no internet address | 7 days, or until you sign out. The server deletes its entry some time after the 7 days |
| Trusted contacts | The name, and the phone number and email address if you type them. SheRoute writes to a contact only when you turn on the overdue alert for a trip and email is set up on the server | Until you delete the contact or the account |
| Trips in Safety Check-in | The destination, the times, if you arrived, the contact that you chose, what came of its overdue alert and your last check-in. A place is saved only when you share your location, and only the last one. Of the trip link, only a value that the server uses to check it | The place of a check-in is deleted when you stop sharing or the trip ends, and the last check-in when the trip ends. The rest is deleted 30 days after that. A trip that you do not end closes 12 hours after its arrival time. When you delete the account, its trips are deleted at once |
| Route history, only while you have turned it on | Your last 10 routes: the exact start and destination and their names, how you travel, what matters most to you, how many options there were, and the time. The start can be the place where you were | Until you turn route history off or delete the account |
| Community reports | What happened, an area of about 250 m, the date, a time band, your text, the day that you sent it and what the moderator decided. If too many reports came from one internet address, a mark for that, but not the address | The text is deleted 30 days after the decision, or after 90 days without one. The day that you sent it goes too, and of the date only the month is kept. The rest stays |

A report is not linked to an account, also when you are signed in. So SheRoute cannot tell which reports are yours. You cannot see a report again or take it back, and deleting an account does not delete reports.

## What SheRoute does not store

- What you write to Rumi, and the numbers of the routes on your screen that go with it. They are used for the answer and then forgotten.
- Places that you search for, and routes that you compare while route history is off.
- Your location when you look for help near you.

**In memory for a short time.** Against abuse, the server counts how often an internet address does some things, for example signing in or sending a report. These counts are not in the database, and they are gone when the server starts again.

**No list of visits.** The access log of the server is off. It would record internet addresses and the pages that people open.

## Your location

SheRoute asks for it only after you press a button, and you can say no. You can search for a place or press on the map instead.

The browser finds the position, not SheRoute. To do that, a browser or a phone may ask a service of its maker, for example Google or Apple, and send it the names of Wi-Fi networks nearby. SheRoute cannot see or change this.

## What others can see

| Who | What |
|---|---|
| Your contact, only with the overdue alert and only when email is set up | One email 15 minutes after your arrival time, with your name, your destination and the arrival time. It never has your position. The mail services on the way can read it |
| Everyone | Of a public report: its type, its rough area, the month, the time of day, and whether a moderator checked it against a second source. Reports of harassment and other sensitive reports appear only when several exist close together, and not before the first of the month after approval. Others may download all this as a file and reuse it, if they name SheRoute as the source (licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The text of a report is never in the file. Copies that others have downloaded cannot be taken back |
| Moderators | Every report, also one that waits or was rejected, and a sensitive one before the public sees it. They see its area, its text, its date and the day that it was sent, until the text and the days are deleted. They also see a mark when more reports than usual came from one internet connection. It does not show the address, but a moderator who uses the same connection could guess from it who sent the report |
| People with your trip link | Your destination, your arrival time and whether you are late. If you share your location when you check in, also the last place and its time. The link stops when you end the sharing or the trip, and by itself 12 hours after your arrival time |
| Whoever runs the server | Everything that is stored. They can read it and copy it. So can every administrator of that computer. Other accounts on it cannot open the database file, but perhaps a copy of it: see [below](#if-you-run-sheroute-for-others) |

## What other companies and services can see

**OpenStreetMap.** Map pictures come from OpenStreetMap's servers. They see your IP address, the area that you are looking at, and that the request comes from SheRoute's address. A directions link opens openstreetmap.org, so that site also sees your destination. When a trip link shows a last place, its page has a link to openstreetmap.org too. When somebody presses it, that site sees the place.

**WhatsApp.** In Safety Check-in, the WhatsApp button opens wa.me, a site of WhatsApp. Its address then holds your trip link and, if your contact has one, the phone number. WhatsApp sees these and your IP address, also when you do not send the message.

**Your phone.** The "Text message" button gives the link and the number to the app on your device that sends text messages. A number that you press to call goes to the phone app. From there, messages and calls are no longer in SheRoute's hands.

SheRoute has no advertising, no statistics about visitors and no other outside service in its pages. The fonts come from SheRoute itself.

## What stays on your phone or computer

SheRoute keeps three things in the browser:

- **The sign-in cookie.**
- **How far you scrolled on a page,** until you close the tab.
- **A pressed button.** When you press "Stop sharing" or "Make a new link", or press "Make a link" again after a reply got lost, SheRoute keeps which button that was and the ID of the trip, until it sees that the link is gone. The reason: a phone can load the page again by itself, and your place must not go to somebody whom you have just cut off. This can stay after the trip has ended, after you sign out and after you delete your account.

The browser and the phone keep things of their own, which SheRoute cannot delete:

- The history of the browser. It can show that you opened SheRoute, where a directions link or a map link went, a trip link that you opened, and the trip link and phone number from the WhatsApp button.
- Pictures of the map. They show the area that you looked at. In our test, Chromium still had them on the disk after it was closed. The map server allows a browser to use them for about a week.
- Your email address and password, if you let the browser save them. Then anyone who uses this phone can sign in as you.
- A copy of your data that you downloaded.
- Messages that you sent and calls that you made.
- A link that you copied. It can stay, even after you copy something else.

**If somebody else looks at your phone,** these are the things to think of first.

## What nobody can promise

- When something is deleted, SheRoute overwrites it in the database file. Traces can stay on the server's disk for a while, because the database makes a temporary copy during each change and removes it without overwriting it.
- A backup made earlier still holds the data until that backup is deleted.

## If you run SheRoute for others

- **Keep the access log off, also in a proxy.** `make start` turns it off in SheRoute. A proxy in front, such as nginx, usually writes one of its own. It would record who searched for what, because `/api/places/search` carries the typed text in its address, and `/t/` and `/api/shared-trips/` carry the secret part of a trip link.
- **Use https.** Browsers give a position only to pages with https or on your own computer. Over https the sign-in cookie is also marked so that it never travels unprotected.
- **Protect the database file and its backups.** Each time SheRoute starts, it sets its SQLite file so that only the account of the server can read it. It does not do this for a copy or for another kind of database. A copy made with `cp` stays closed to other accounts, but one from `sqlite3` or `tar` is usually open to them. Close it yourself: `chmod 600 <copy>`. Delete backups after a time that fits the 30 days above.
- **Choose moderators with care.** They read what people write about harassment.
- **Change the texts if you change the app.** If you add statistics, another map server or a backup plan, say so on the page.
