# Implementation status

What was found in the repository, what was done in each phase of the roadmap, and what is still open. As of 29 December 2026.

## What the audit found

SheRoute had moved from Peshawar to Leeds, and the move was not finished. The app started, but its main features did not work.

| Found | Effect | Now |
|---|---|---|
| `compare()` treated a list as a dictionary | Every route comparison failed | Fixed |
| `ml_results.json` had an old label that the schema refuses | Every page about the study showed an error | Trained again from the official files |
| A UK phone number got the country code +92 | Links to a trusted contact went to a wrong number | Fixed, and tested |
| Trusted contacts and route history were no longer in Settings | Nobody could add a contact or turn on recent routes | Back, with the full text about privacy |
| Rumi had no support line after the move | "I was raped" got only 999 and 112 | Three checked lines, and Samaritans for thoughts of suicide |
| Longitudes in Leeds are negative | The file of public reports had a mark in front of each longitude | Fixed |
| The size of a map square was the one of Peshawar | The search for groups of reports was not tuned for Leeds | Measured again |
| Health centres, a square and a laboratory were listed as hospitals | Misleading when somebody looks for emergency care | Corrected, with the reasons in `data/geographic/exclusions.json` |
| Survey tables and casualty totals were read from files that git ignores | Those pages were empty in a new copy | Small files in `data/processed` |
| Five test files of the server could not be loaded, and 450 of 1,642 tests of the pages failed | Nobody could see what was broken | See [Tests](#tests) |

## The phases

| Phase | State | What there is |
|---|---|---|
| 1 Audit and foundation | Done | This page, and tests that run |
| 2 Safety Map | Done | The map takes about 70% of the workspace beside the menu. Panel that can be hidden, full screen, groups of signs, layers in one row, legend, filters, details of what is pressed, phone layout |
| 3 SafeRoute | Done, with limits | Search for both ends, up to three ways on foot or by car, directions, four weights, an order with every number, past collisions with severity, walkways, lighting, reports, places on the way, sources with their age |
| 4 Nearby Help | Done, with limits | Twelve services checked by hand, each with its source and date, apart from the places of OpenStreetMap |
| 5 Community Reports | Done | It was there and works: report without an account, moderation, rough places, waiting time for sensitive kinds, map, routes |
| 6 Check-in and sharing | Done | Trip, link, check-in with or without a position, arrival, cancelling, and one real email when a trip is late |
| 7 Dashboard | Done | Destination first, open trip, recent routes that can be compared again, support day and night |
| 8 Rumi | Done, with limits | Explains the routes on the screen with their numbers. It is still a guide with prepared answers |
| 9 Insights and ML | Done | One page leads to five parts that stay apart. The models are explained with their weak scores |
| 10 Security and validation | Partly | Accounts, sessions, limits, deletion and privacy were there and are tested. See what is open |

## What is open

- **Email needs a mail server.** Without `SHEROUTE_SMTP_HOST` and `SHEROUTE_SMTP_FROM`, nobody is contacted, and the app says so. It was tested with a mail server on the same computer, not with a real provider.
- **The browser tests in `frontend/e2e` were not run and not updated,** apart from the list of pages. They need `make` and a download of Chromium, and some still expect the older texts.
- **Some tests of the server do not run on Windows,** because they need `make` or file modes. They have to be run on a Mac or on Linux.
- **On Windows, the database file is not closed to other accounts of the computer.** Windows has no such file mode. Use an account of your own.
- **Police help desks.** Their opening hours could not be confirmed, so the list has only 101.
- **Lighting is known for about 15% of the streets.** It is shown and does not count in the order of routes.
- **Community reports count in the order only from 30 verified ones.** A new installation has none.
- **The phrases in Urdu, Roman Urdu and Pashto** that Rumi understands were not checked by people who speak these languages.
- **Not ready for the public.** There is no reset of a password, no confirmation of an email address, and one server process. The map pictures come from the server of OpenStreetMap, which is not meant for many visitors. [limitations.md](limitations.md) has the full list.

## Tests

`make test`, or `scripts\windows.ps1 test` on Windows, runs the tests of the server, of the pages, and the check of types. They also compare the tables in these documents with the files and the code.
