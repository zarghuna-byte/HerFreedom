# Data sources and licences

Where everything that SheRoute shows comes from, who made it, and under which licence.

| Source | Used for | Licence | Where it is |
|---|---|---|---|
| OpenStreetMap | Streets, facilities, place names and map pictures | ODbL 1.0 | `data/geographic/`, the drawing of the streets on the first page (`frontend/src/content/peshawar-streets.svg`), and the map server for the pictures |
| STATS19 | The UK road-collision study only | Open Government Licence v3.0 | Results in `data/processed/ml_results.json` |
| Community reports | Safety Map, Reports & Insights | CC BY 4.0 | The database of each installation |
| Official and news websites | Emergency numbers | See the table below | `frontend/src/content/emergency-contacts.json` |

## Map of Peshawar

**© OpenStreetMap contributors.** The data is available under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/). Everybody can correct OpenStreetMap, so it can hold mistakes and gaps.

- **The snapshot.** The streets, facilities and place names are a copy from 25 December 2026, saved in the repository. The drawing on the first page is made from the same copy. The exact time is `osm_timestamp` in [manifest.json](../data/geographic/manifest.json). The app does not ask OpenStreetMap for them again.
- **The pictures.** The map in the background is different: the browser loads its pictures from OpenStreetMap's own server while somebody looks at the map. [privacy.md](privacy.md) says what that server sees. It runs on donated resources and has [rules for its use](https://operations.osmfoundation.org/policies/tiles/). For many visitors, choose another map server with `SHEROUTE_TILE_HOST` and `VITE_TILE_URL`.
- **The area.** SheRoute covers a rectangle around Peshawar. Outside it, it knows nothing.
- **What we changed** stands in [data/geographic/README.md](../data/geographic/README.md), with the list of entries that a person left out by hand.

If you share a changed version of this data, credit OpenStreetMap contributors and use the same licence.

### Facilities near a point

Nearby Help asks the API for facilities with `POST /api/facilities/nearby`, not with a GET request. The reason is privacy: the point can be the place where somebody is, and the address of a GET request often ends up in logs and in the browser's history.

Names, types and phone numbers of facilities are copied from the map. Nobody has called these numbers to check them. "Hospital" does not mean that there is emergency care.

## UK road collisions

**UK road-collision study. Not about Peshawar and not about harassment.**

The records are STATS19, the [road safety open data](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data) of the Department for Transport, for 2021 to 2025. They hold collisions in Great Britain that the police recorded and in which someone was hurt.

Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).

The raw files are not in the repository. `make ml` downloads them. [data/README.md](../data/README.md) describes the files, the cleaning and the columns that are left out.

## Community reports

They come from people who use SheRoute and chose to send one. A moderator reads each report before it is public. Reports & Insights offers the public ones as a file for a spreadsheet.

**Licence:** [Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Anyone may use and share this file, also changed and also to earn money. They must credit SheRoute, link to the licence and say if they changed something. This cannot be taken back for copies that somebody has already downloaded. It is only about what is in the file, never about the text of a report. The report form names this licence before somebody sends a report. The name of the licence stands in `REPORTS_LICENCE` in `backend/services/insight_service.py`. If you change it, change the form and the privacy texts too.

A new installation has no reports. SheRoute never fills the gap with invented ones.

## Emergency numbers

The app shows these six. "Confirmed" means that a page of the government gives the number. It does not mean that somebody called it.

| Name | Number | Source | Checked on | Confirmed |
|---|---|---|---|---|
| Rescue 1122 | 1122 | https://rescuekp.gov.pk/ | 2026-12-25 | Yes |
| Police | 15 | https://www.kppolice.gov.pk/contact.php?pid=56 | 2026-12-25 | Yes |
| Pakhtunkhwa Emergency Helpline | 911 | https://hd.kp.gov.pk/home | 2026-12-26 | Yes |
| Human Rights helpline | 1099 | https://mohr.gov.pk/Detail/YWRiYjU0NzktMGE2Zi00NDYyLTljNzktMTA2N2M2MjBlZWZl | 2026-12-25 | Yes |
| Bolo helpline for women | 0800-22227 | https://swkpk.gov.pk/bolohelpline.php | 2026-12-25 | Yes |
| Rozan Counseling Helpline | 0800-22444 | https://rozan.org/rozan-counseling-helpline/ | 2026-12-25 | **No** |

- **911** is on the page of the Home Department of Khyber Pakhtunkhwa. What it is for and its hours come from news reports, for example [Dawn on 2 July 2026](https://www.dawn.com/news/2012368). We could not check the hours on a government page.
- **Rozan** gives its number on its own website. We could not confirm it on a government page. It is a counselling line, open on weekdays during the day. It is not an emergency line and not a crisis line for thoughts of suicide.
- **Opening hours** of the police, 1099 and Bolo come from a [directory](https://wdd.punjab.gov.pk/system/files/Referral%20Directory%20KPK_UNTF_0.pdf) with information collected up to April 2023, so they may be out of date. The app says so.

Numbers change. Whoever runs SheRoute should check them again from time to time and change the file, with the new date.

## Software and fonts

These parts are sent to the browser, so their licences matter to everybody who passes SheRoute on. The full list with versions is in `frontend/package-lock.json`.

| Part | Licence |
|---|---|
| Fonts Bricolage Grotesque and Figtree | SIL Open Font License (OFL-1.1). They are served by SheRoute itself, not by a font service |
| Leaflet, which draws the map | BSD-2-Clause |
| **react-leaflet** and `@react-leaflet/core`, which connect Leaflet to the pages | **Hippocratic License 2.1** |
| The other packages, such as React, React Router and Recharts | MIT, ISC and BSD licences |

**The licence texts.** Most of these licences ask for their text to be passed on together with the software. Each build of the pages writes all of them into `frontend/dist/licences.txt`, and SheRoute serves this file at `/licences.txt`. Leave it with the pages when you pass them on. `make dev` does not make it.

**About react-leaflet.** The Hippocratic License is not an open-source licence in the sense of the Open Source Initiative, because it has conditions about what the software may be used for. It forbids uses that break human rights laws, and it asks for its text to be passed on together with the software. Read [the licence](https://github.com/PaulLeCam/react-leaflet/blob/master/LICENSE.md) before you build something on SheRoute. Without this package, the map parts of the pages would have to call Leaflet directly.

The packages of the server are listed in [requirements.txt](../requirements.txt). They are installed from PyPI and are not part of this repository.
