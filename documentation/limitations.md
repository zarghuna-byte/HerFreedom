# Limitations

What SheRoute cannot do, and what that means for you. Read this before you rely on it, and before you let other people use it.

**The most important ones**

- SheRoute cannot tell you whether a route or a place is safe. It shows what is recorded, and most things are not recorded.
- SheRoute does not call for help. It can send one email to a contact when a trip is late, but only if whoever runs the server has set up email, and an email can arrive late or not at all.
- This version was made to be tried out on one computer, not for many visitors.

Some numbers below come from trials with made-up data on one laptop during development. No file in the repository holds them, and they are marked with "in trials". They show the size of a problem, not an exact value.

## Accounts

- **Email addresses are not confirmed.** Anybody can register with an address that is not theirs. Do not treat the address of an account as proof of who somebody is, also not when you make somebody a moderator.
- **A forgotten password cannot be reset.** SheRoute sends no email to its users. The account and its trips stay locked, and you have to register again with another address.
- **Registration shows whether an address is already used.** So somebody can find out that a certain person has an account.
- **People who share an internet address share the limit for wrong passwords.** After ten wrong passwords for your email address from your network, nobody on that network can sign in with it for up to 15 minutes, also not with the right password.
- **In some browsers, other tabs do not hear that you have signed out.** These browsers do not have `BroadcastChannel` or refuse it. Your name, email address, contacts and trip can still be on the screen of another tab then. So can your route, the places near you and a report that you have not sent. Close the other tabs yourself.
- **A sign-out that takes very long can also sign out the next person.** When somebody else signs in to the same browser before the answer to your sign-out arrives, the answer can sign out that person too. They have to sign in again, and what they have typed can be lost.

## Map data

- **Most street lighting is not mapped.** [methodology.md](methodology.md#comparing-routes) has the share. So SheRoute often says that the lighting is not known, and lighting does not change the order of the routes.
- **Past collisions are not a measure of risk.** Nobody counted how many people use a street, so a busy street looks worse than a quiet one with the same risk. The records hold only collisions with an injury that the police recorded, and none is newer than the last year of the study.
- **The order of the routes depends on choices.** How a gap is measured, and which differences count as none, was decided by people. The page shows every number, so that she can decide otherwise.
- **Directions are worked out from the map.** A turn can be forbidden, and unnamed paths can be hard to recognise.
- **Most walkways are not mapped either.** Two routes can look the same to SheRoute although one has a good walkway.
- **The driving network is not complete.** A route can be a detour, and a real road can be missing from it. Follow the signs on the road, not the line on the screen.
- **Only the support services are checked.** Each was compared with an official page on the date that it shows. Numbers and hours can change after that, and the list does not have every service. We could not confirm the opening hours of police help desks.
- **Other facilities and their phone numbers are not checked.** They come from OpenStreetMap. A place can be closed, moved or missing, and a hospital does not always have emergency care. Call ahead when you can.
- **Search finds only names that are on the map,** in the spelling of the map. When a place is missing, press on the map instead.
- **Times leave out traffic, stairs and waiting.** Plan more time.

## Community reports

- **Few reports do not mean lower risk.** Most events are never reported. A new installation has no reports at all.
- **Reports without a text can count as one.** Two people can report the same thing in the same map square, on the same day and in the same part of the day. When neither wrote a text, SheRoute cannot tell their reports from one report that was sent twice, and it keeps only the first. So the real number can be higher.
- **Planted reports can make an area visible.** Somebody who sends several false reports that a moderator believes can make an area look bad. Moderators should look for reports that are alike.
- **Sensitive reports come late.** Reports about harassment or worrying conditions appear in the next month at the earliest. When fewer than three are in the same square, they may never appear.
- **A decision from an old page overrules a colleague without a warning.** When two moderators have the same report open, the last decision counts. Load the page again before you decide.
- **You have to trust the moderators and everybody who can read the database.** They see the texts. Somebody who also shares your internet connection could guess which report is yours from the mark for too many reports.
- **People who share an internet address share the count of reports.** From the sixth report in an hour on, reports are shown to moderators last, and in a flood they can be deleted unread.

## Groups of reports

These are the circles on the Safety Map, also called hotspots.

- **The search misses many groups.** In trials, it found about 60 percent of groups that were spread over 200 metres, and about 15 percent at 250 metres. Of dense places on a road that is busy everywhere, it found 25 to 40 percent. No circle does not mean that a place has few problems.
- **It can show false groups.** In trials with reports spread evenly along busy roads, it showed a group that was not there in up to 1.5 percent of the cases with one road, 9 percent with three and 31 percent with ten. A circle is a reason to look closer, not a fact.

## Rumi

- **Rumi follows rules. It is not a language model.** It knows a fixed list of questions about SheRoute. It answers in English. Only when a message sounds urgent, it can add one line in Urdu, Roman Urdu or Pashto that says to call the numbers.
- **It misses about half of the urgent messages that use new words.** In a test with 96 urgent messages that it was not made for, it recognised 48. That is why the emergency numbers also stand beside every reply when Rumi does not understand. Do not wait for Rumi in an emergency. Use the Emergency button or call.
- **The phrases in Urdu, Roman Urdu and Pashto were not checked by people who speak these languages.** This is true for the urgent phrases that Rumi knows and also for the line that it shows. It has to be done before real use.
- **There is no limit on the number of messages.** One message takes the server a few milliseconds, but somebody could send very many.

## Safety Check-in

- **The overdue alert needs an email server.** Without one, nobody is told, and the page says so. With one, a contact with an email address gets one email 15 minutes after the arrival time. "Sent" means that the mail server took it, not that somebody read it. The server has to be running at that time.
- **Reminders work only while SheRoute is open in the same tab.** When the phone locks or closes the tab, there may be no reminder.
- **"I'm OK" does not move your arrival time.** You can still be shown as late. Press "Add 15 minutes" to move it.
- **"Stop sharing" needs the internet.** When the connection fails, people with the link can still see it and the last place until the request arrives. In the worst case the page waits up to 15 seconds. It sends no new place in that time.
- **After "Make a new link", your place is not sent** until SheRoute knows that the old link is gone, or until you choose to share again. So a check-in can arrive without a place.
- **After a failed "Stop sharing", that browser keeps your place back** until you press "Stop sharing" there again, also when you have made a new link on another device.
- **The address of a trip link is shown only once.** After you sign out, or when the page is loaded again, you have to make a new link to see one.
- **A small note can stay in the browser** about a button that you pressed. [privacy.md](privacy.md#what-stays-on-your-phone-or-computer) describes it.

## UK road-collision study

**UK road-collision study. Not about harassment or personal safety.**

- **It is about Great Britain as a whole, and its groups are about Leeds.** SafeRoute counts the records along a route. The models themselves do not change the order of the routes.
- **The models are weak, and the forest learned its own years partly by heart.** The random forest scored 0.493 (macro-F1) on the years that it learned from, and logistic regression 0.348. These two numbers are in the notebook [03_supervised_learning.ipynb](../notebooks/03_supervised_learning.ipynb). On the new year 2025, the forest fell much further:

| Number | Value | Place in `data/processed/ml_results.json` |
|---|---|---|
| Random forest on 2025: macro-F1 | 0.396 | `classifier.models.random_forest.macro_f1` |
| Logistic regression on 2025: macro-F1 | 0.344 | `classifier.models.logistic_regression.macro_f1` |
| Severity follows from the injuries, 2021 | 49.6% | `data_quality.injury_based_share_per_year.2021` |
| Severity follows from the injuries, 2025 | 86.5% | `data_quality.injury_based_share_per_year.2025` |

- **The way of recording severity changed.** The last two rows show it. The new way calls more collisions serious. So every comparison of severity over the years needs this remark, and a rise does not have to mean that collisions became worse.
- **The groups in Leeds are weak.** They run into each other, and their centres say little about where the next collisions are.
- **"Unusual" records are only rare ones.** Rare does not mean dangerous.

## Running it for others

- **One server process.** The limits against abuse are kept in the memory of that process. With several processes, each would count for itself. After a restart, they start from zero.
- **Many reports make it slower.** In trials with 10,000 public reports and 20 people at once, the summary for the Dashboard took 1.7 seconds and a check-in 0.26 seconds. With 54 people, it was 4.9 and 1.7 seconds.
- **The search for groups needs memory.** In trials it took 73 MB for 10,000 reports, and 629 MB when every square of the city had a report. Keep that much free.
- **One internet address can hold up route comparisons** for others for about five seconds, before its limit stops it. The limit is for one minute, so this can come back every minute. The public map addresses have no limit for each visitor.
- **IPv6 is counted in blocks (/64).** Somebody with a larger block gets more tries, and people in one block share the limits.
- **Only simple migrations.** When SheRoute starts, it adds new columns to an older database file. It never changes or removes one. For any other change you have to start with a new file or change it by hand.
- **Stop the server before you work on the database file.** A command such as `VACUUM` blocks the file, and requests fail meanwhile.
- **An old database file needs one `VACUUM`.** This is only for a file from before SheRoute began to overwrite deleted data. Until then it can still hold deleted texts.
- **At least 1,024 open files.** Each visitor needs one or two. `make start` raises the limit where it can. If you start the server in another way, set it yourself.
- **A wrong `SHEROUTE_ALLOWED_ORIGINS` breaks more than signing in.** Nearby Help, route comparisons and the summary of an area on the Safety Map then also fail, with a 403 and the code `bad_origin`. Write the address exactly as people type it, with `https://` and without a slash at the end.
- **Old texts are deleted only while the server runs.** After a pause, it catches up when it starts.

## What was tested, and what was not

- The app was tested only in **Chromium**, the base of Chrome and Edge, in the size of a phone and of a desktop.
- Not tested: Safari, Firefox, a real phone, a screen reader, and downloads in browsers inside other apps, such as the one that opens when you press a link in a chat.
- It was only installed and started on a Mac.
