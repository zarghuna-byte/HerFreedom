# Data sources and licences

Where everything that SheRoute shows comes from, who made it, and under which licence.

| Source | Used for | Licence | Where it is |
|---|---|---|---|
| OpenStreetMap | Streets, facilities, place names and map pictures | ODbL 1.0 | `data/geographic/`, the drawing of the streets on the first page (`frontend/src/content/leeds-streets.svg`), and the map server for the pictures |
| STATS19 | The road-collision study, the past collisions on the Safety Map, and the collisions along a route | Open Government Licence v3.0 | `data/processed/` |
| ONS and DfT surveys | Two research pages | Open Government Licence v3.0 | `data/processed/research_harassment.json` and `research_transport.json` |
| Pages of support services, the NHS, GOV.UK and Leeds City Council | The support services in Nearby Help | Only facts are used, with a link to each page | `backend/content/support_directory.json` |
| Community reports | Safety Map, Reports & Insights | CC BY 4.0 | The database of each installation |
| Official and news websites | Emergency numbers | See the table below | `frontend/src/content/emergency-contacts.json` |

## Map of Leeds

**© OpenStreetMap contributors.** The data is available under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/). Everybody can correct OpenStreetMap, so it can hold mistakes and gaps.

- **The snapshot.** The streets, facilities and place names are a copy from 27 December 2026, saved in the repository. The drawing on the first page is made from the same copy. The exact time is `osm_timestamp` in [manifest.json](../data/geographic/manifest.json). The app does not ask OpenStreetMap for them again.
- **The pictures.** The map in the background is different: the browser loads its pictures from OpenStreetMap's own server while somebody looks at the map. [privacy.md](privacy.md) says what that server sees. It runs on donated resources and has [rules for its use](https://operations.osmfoundation.org/policies/tiles/). For many visitors, choose another map server with `SHEROUTE_TILE_HOST` and `VITE_TILE_URL`.
- **The area.** SheRoute covers a rectangle around the city of Leeds. Outside it, it knows nothing.
- **What we changed** stands in [data/geographic/README.md](../data/geographic/README.md), with the list of entries that a person left out by hand.

If you share a changed version of this data, credit OpenStreetMap contributors and use the same licence.

### Facilities near a point

Nearby Help asks the API for facilities with `POST /api/facilities/nearby`, not with a GET request. The reason is privacy: the point can be the place where somebody is, and the address of a GET request often ends up in logs and in the browser's history.

Names, types and phone numbers of facilities are copied from the map. Nobody has called these numbers to check them. "Hospital" does not mean that there is emergency care.

## UK road collisions

**UK road-collision study. Not about harassment or personal safety.**

The records are STATS19, the [road safety open data](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data) of the Department for Transport, for 2021 to 2025. They hold collisions in Great Britain that the police recorded and in which someone was hurt.

Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).

The raw files are not in the repository. `make ml` downloads them. [data/README.md](../data/README.md) describes the files, the cleaning and the columns that are left out.

## Community reports

They come from people who use SheRoute and chose to send one. A moderator reads each report before it is public. Reports & Insights offers the public ones as a file for a spreadsheet.

**Licence:** [Creative Commons Attribution 4.0 (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/). Anyone may use and share this file, also changed and also to earn money. They must credit SheRoute, link to the licence and say if they changed something. This cannot be taken back for copies that somebody has already downloaded. It is only about what is in the file, never about the text of a report. The report form names this licence before somebody sends a report. The name of the licence stands in `REPORTS_LICENCE` in `backend/services/insight_service.py`. If you change it, change the form and the privacy texts too.

A new installation has no reports. SheRoute never fills the gap with invented ones.

## Emergency numbers

"Confirmed" means that a page of the government gives the number. It does not mean that somebody called it.

| Name | Number | Source | Checked on | Confirmed |
|---|---|---|---|---|
| UK emergency services | 999 | https://www.gov.uk/guidance/999-and-112-the-uks-national-emergency-numbers | 2026-12-27 | Yes |
| UK emergency services | 112 | https://www.gov.uk/guidance/999-and-112-the-uks-national-emergency-numbers | 2026-12-27 | Yes |

## Support services

Each one was compared with the page in the table. What that page does not say is left empty in the app. A service is marked "For women" only when its own page says so, and a hospital or a health centre never is.

| Name | Number | Page | Checked on |
|---|---|---|---|
| The Hazlehurst Centre, West Yorkshire SARC | 0330 223 0099 | [The Hazlehurst Centre](https://www.hazlehurstcentre.org/) | 2026-12-29 |
| Support After Rape and Sexual Violence Leeds (SARSVL) | 0808 802 3344 | [Rape Crisis England & Wales](https://rapecrisis.org.uk/find-a-centre/support-after-rape-and-sexual-violence-leeds) | 2026-12-29 |
| 24/7 Rape and Sexual Abuse Support Line | 0808 500 2222 | [Rape Crisis England & Wales](https://247sexualabusesupport.org.uk/) | 2026-12-29 |
| Leeds Domestic Violence Service | 0113 246 0401 | [Leeds City Council](https://www.leeds.gov.uk/one-minute-guides/leeds-domestic-violence-service) | 2026-12-29 |
| National Domestic Abuse Helpline (Refuge) | 0808 2000 247 | [Refuge](https://www.nationaldahelpline.org.uk/) | 2026-12-29 |
| Karma Nirvana, Honour Based Abuse Helpline | 0800 5999 247 | [Karma Nirvana](https://karmanirvana.org.uk/get-help/our-support-services/helpline/) | 2026-12-29 |
| Women's Health Matters | None | [Women's Health Matters](https://www.womenshealthmatters.org.uk/contact-us) | 2026-12-29 |
| Basis Yorkshire | 0113 243 0036 | [Basis Yorkshire](https://basisyorkshire.org.uk/contact-us/) | 2026-12-29 |
| Leeds General Infirmary, A&E | None | [NHS](https://www.nhs.uk/services/hospital/leeds-general-infirmary/RR801/departments/SRV0001/accident-and-emergency-services) | 2026-12-29 |
| St James's Hospital, A&E | None | [NHS](https://www.nhs.uk/services/hospital/st-james-s-hospital/RR813/departments/SRV0001/accident-and-emergency-services) | 2026-12-29 |
| Police, when it is not an emergency | 101 | [GOV.UK](https://www.gov.uk/contact-police) | 2026-12-29 |
| Samaritans | 116 123 | [Samaritans](https://www.samaritans.org/) | 2026-12-29 |

Two things that we found while checking, and that whoever updates the list should know:

- Some directories give another number for the Hazlehurst Centre. Its own site and the NHS both give the one above.
- The page of West Yorkshire Police could not be read by our check. So the list has 101, which GOV.UK confirms, and no opening hours of help desks.

Numbers change. Whoever runs SheRoute should check them again from time to time and change the files, with the new date.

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
