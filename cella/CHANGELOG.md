# Changelog

## [0.54.0](https://github.com/cellajs/cella/compare/0.53.0...0.54.0) (2026-12-14)


### ⚠ BREAKING CHANGES

* a conditional write relies on its row lock, channel modules call shared functions, and a bundle starts as building ([#2060](https://github.com/cellajs/cella/issues/2060))
* the API's internal listener moves to port 4009, and an app can take number 4 ([#2055](https://github.com/cellajs/cella/issues/2055))
* a phone's table bar moves what it has no room for into the view menu, the create check is requireCanCreate, and bench ids come from a name ([#2054](https://github.com/cellajs/cella/issues/2054))
* sign-in through GitHub, Google and Microsoft is removed ([#2053](https://github.com/cellajs/cella/issues/2053))
* useSearchParams takes the list's own search schema, the docs viewer shows more of each schema, and request rows are kept 90 days ([#2051](https://github.com/cellajs/cella/issues/2051))
* config takes upload limits, service paths and the brought-along role, unstamped rows hold a seq below 0, and tailwind.css drops what another class covers ([#2050](https://github.com/cellajs/cella/issues/2050))
* the lens system goes, and the API and its client name their release on every request ([#2049](https://github.com/cellajs/cella/issues/2049))
* a review line in every file, a monitor asks for the app's counts over OTLP, and the seeded admin starts with MFA on ([#2048](https://github.com/cellajs/cella/issues/2048))
* the app counts' address moves to appConfig.monitoring.countsUrl, and APP_COUNTS_KEY is the only env value ([#2047](https://github.com/cellajs/cella/issues/2047))

### 🎉 New features

* a phone's table bar moves what it has no room for into the view menu, the create check is requireCanCreate, and bench ids come from a name ([#2054](https://github.com/cellajs/cella/issues/2054)) ([6f7bcc2](https://github.com/cellajs/cella/commit/6f7bcc2a1e8b9446cf04320f5d77d62552c706da))
* a query or transaction span names its request's route and method ([#2057](https://github.com/cellajs/cella/issues/2057)) ([60e5764](https://github.com/cellajs/cella/commit/60e5764251fc6e6cd382738b0f39ee7ff7de8743))
* a review line in every file, a monitor asks for the app's counts over OTLP, and the seeded admin starts with MFA on ([#2048](https://github.com/cellajs/cella/issues/2048)) ([31318a5](https://github.com/cellajs/cella/commit/31318a571258a4b10368b75c900d91c91d81f73b))
* sign-in through GitHub, Google and Microsoft is removed ([#2053](https://github.com/cellajs/cella/issues/2053)) ([da1cc3e](https://github.com/cellajs/cella/commit/da1cc3e4bc45d206988a68873fb6c546188fe569))
* the API's internal listener moves to port 4009, and an app can take number 4 ([#2055](https://github.com/cellajs/cella/issues/2055)) ([07cde71](https://github.com/cellajs/cella/commit/07cde716eedc244bb1515b4736dce0ccd0e9abba))
* the app counts' address moves to appConfig.monitoring.countsUrl, and APP_COUNTS_KEY is the only env value ([#2047](https://github.com/cellajs/cella/issues/2047)) ([6098a64](https://github.com/cellajs/cella/commit/6098a64ed260962cfde3d9653e86cc47529a4c9a))
* the jobs service posts the app's counts to a monitor, the CLI moves to 0.15.5, and the docs search highlights what it matches ([#2045](https://github.com/cellajs/cella/issues/2045)) ([33a2f0c](https://github.com/cellajs/cella/commit/33a2f0c0ca075266e409ccf4388c4e550665d987))
* the lens system goes, and the API and its client name their release on every request ([#2049](https://github.com/cellajs/cella/issues/2049)) ([0895815](https://github.com/cellajs/cella/commit/0895815e77257b6950be5f8a4449c2f07a5b5522))


### 🐞 Bug fixes

* an invite, a delete and a profile save report their result after their form closes, and dependencies are updated ([#2061](https://github.com/cellajs/cella/issues/2061)) ([4105e65](https://github.com/cellajs/cella/commit/4105e6516385a99b95686315b26860cb09dc06e1))
* names in invitation emails stay text that mail apps do not link, and a security email names the connected account ([#2056](https://github.com/cellajs/cella/issues/2056)) ([013a74f](https://github.com/cellajs/cella/commit/013a74f2fcda3f9af67655ce7898190bfd946f88))
* seven auth review findings: a connected account and its address can be removed, a system admin's sign-in asks for the admin's own factor, and a confirmed invitation keeps its lifetime ([#2052](https://github.com/cellajs/cella/issues/2052)) ([a341956](https://github.com/cellajs/cella/commit/a341956c0647b2cb9658810175c92ce0c1b1c7be))


### 🔧 Small improvements

* a conditional write relies on its row lock, channel modules call shared functions, and a bundle starts as building ([#2060](https://github.com/cellajs/cella/issues/2060)) ([c7930ae](https://github.com/cellajs/cella/commit/c7930ae33ace97daeeba8a3860f34ebc20bf2666))
* config takes upload limits, service paths and the brought-along role, unstamped rows hold a seq below 0, and tailwind.css drops what another class covers ([#2050](https://github.com/cellajs/cella/issues/2050)) ([fe7e96f](https://github.com/cellajs/cella/commit/fe7e96fcda618c95bda4d2dbdb64d0dcc00e3dee))
* lookups are planned once per connection, lists know an organization's tenant, and an edit takes fewer round trips ([#2058](https://github.com/cellajs/cella/issues/2058)) ([4df15c6](https://github.com/cellajs/cella/commit/4df15c681ee35ee1a5ee9074f50eb3bc65e0bbd1))
* pnpm sdk runs in one process, the Hanko account export is removed, and the email templates are reviewed ([#2059](https://github.com/cellajs/cella/issues/2059)) ([7125567](https://github.com/cellajs/cella/commit/7125567e5d4e814d4bad259f9b4bd8ea4bb081e3))
* useSearchParams takes the list's own search schema, the docs viewer shows more of each schema, and request rows are kept 90 days ([#2051](https://github.com/cellajs/cella/issues/2051)) ([6b71dab](https://github.com/cellajs/cella/commit/6b71dab323f8b9db2c688e7071927753cca1db8c))


### 🏗️ Build & deps

* vitest runs in CI take every core of the runner ([#2044](https://github.com/cellajs/cella/issues/2044)) ([b4f4c2b](https://github.com/cellajs/cella/commit/b4f4c2b67adc1f8634d7a4c7ad67ea44f79f0018))


### 🧪 Tests

* three tests of the release suites follow the code they check ([#2062](https://github.com/cellajs/cella/issues/2062)) ([1d23c84](https://github.com/cellajs/cella/commit/1d23c846803e09255074d08385c11c58bcb26b50))

## [0.53.0](https://github.com/cellajs/cella/compare/0.52.0...0.53.0) (2026-12-10)


### ⚠ BREAKING CHANGES

* the privacy page lists Tracy and drops SURFconext, the legal text loads before paint, and the CLI moves to 0.15.3 ([#2043](https://github.com/cellajs/cella/issues/2043))
* uploads open in a panel of the app's own components, built on Uppy's headless hooks ([#2041](https://github.com/cellajs/cella/issues/2041))
* a tenant is named by its organization, the privacy page names its monitoring service, and four app files go ([#2040](https://github.com/cellajs/cella/issues/2040))
* bench seeds and the stack sampler come from the CLI ([#2038](https://github.com/cellajs/cella/issues/2038))
* Biome runs without a project scan, email bodies are layout children, and the bundle format sheds unread parts ([#2034](https://github.com/cellajs/cella/issues/2034))
* a handler's context holds what its guards set, and a non-null assertion is refused outside tests ([#2032](https://github.com/cellajs/cella/issues/2032))
* seen marks and notifications are unique per user, and activities lose two unused indexes ([#2031](https://github.com/cellajs/cella/issues/2031))
* a query that reads one row says it can find none ([#2029](https://github.com/cellajs/cella/issues/2029))
* the migration history is one baseline, which a database at the squash point records
* types move beside their users, and a row's writer is one ActorRef object ([#2028](https://github.com/cellajs/cella/issues/2028))
* a backend module changes a template operation only through the mutation bus or its product block ([#2026](https://github.com/cellajs/cella/issues/2026))

### 🎉 New features

* a tenant is named by its organization, the privacy page names its monitoring service, and four app files go ([#2040](https://github.com/cellajs/cella/issues/2040)) ([f88f629](https://github.com/cellajs/cella/commit/f88f6295d6c21bfb83a9257260761b3ae4f507fe))
* the create-cella manifest names the changelog docs page, which a new app points at its own changelog ([#2037](https://github.com/cellajs/cella/issues/2037)) ([e8b5c84](https://github.com/cellajs/cella/commit/e8b5c848b79cb43a633f1b82c17501ad50d6fbff))
* the privacy page lists Tracy and drops SURFconext, the legal text loads before paint, and the CLI moves to 0.15.3 ([#2043](https://github.com/cellajs/cella/issues/2043)) ([333ab67](https://github.com/cellajs/cella/commit/333ab67e90c145ff7252bf26d2f50d23f476fb4d))
* the reload prompt names the new version and since when, and the version opens its changelog ([#2036](https://github.com/cellajs/cella/issues/2036)) ([4a7676d](https://github.com/cellajs/cella/commit/4a7676d2ebf9151dafecdddab12f798b7b264879))
* uploads open in a panel of the app's own components, built on Uppy's headless hooks ([#2041](https://github.com/cellajs/cella/issues/2041)) ([9cfb6d3](https://github.com/cellajs/cella/commit/9cfb6d3a5758fdf2b539a9bb5e5156e901b69ab7))


### 🐞 Bug fixes

* a query that reads one row says it can find none ([#2029](https://github.com/cellajs/cella/issues/2029)) ([cd510d6](https://github.com/cellajs/cella/commit/cd510d62e38528a32e53c7d65cbf7c00358f99d9))
* showcase tenants and attachments carry their seeded dates, and the marketing screenshots are re-shot ([#2042](https://github.com/cellajs/cella/issues/2042)) ([3825ac0](https://github.com/cellajs/cella/commit/3825ac0e9c8a4a20148cf0bafc77ebfac375eb3d))


### 🔧 Small improvements

* a backend module changes a template operation only through the mutation bus or its product block ([#2026](https://github.com/cellajs/cella/issues/2026)) ([77a0f43](https://github.com/cellajs/cella/commit/77a0f4372ed0898bf79fcdde33f337f0745d0bf1))
* a handler's context holds what its guards set, and a non-null assertion is refused outside tests ([#2032](https://github.com/cellajs/cella/issues/2032)) ([d6f8828](https://github.com/cellajs/cella/commit/d6f882873336e502f63eba2bb83149146077c001))
* a helper that reads the request takes RequestContext ([#2033](https://github.com/cellajs/cella/issues/2033)) ([971d92b](https://github.com/cellajs/cella/commit/971d92bac0e80bf5c9de07052b2d7d861a2038e3))
* bench seeds and the stack sampler come from the CLI ([#2038](https://github.com/cellajs/cella/issues/2038)) ([1849c12](https://github.com/cellajs/cella/commit/1849c123eb66eaa98271a6191acda09e4f9d0cca))
* Biome runs without a project scan, email bodies are layout children, and the bundle format sheds unread parts ([#2034](https://github.com/cellajs/cella/issues/2034)) ([4088e95](https://github.com/cellajs/cella/commit/4088e9532e31a4551c10edf7b1ba7d28a16af7d0))
* seen marks and notifications are unique per user, and activities lose two unused indexes ([#2031](https://github.com/cellajs/cella/issues/2031)) ([21cfa59](https://github.com/cellajs/cella/commit/21cfa590f5fceb8d162773f5191975af9d15ead2))
* the migration history is one baseline, which a database at the squash point records ([ef9745b](https://github.com/cellajs/cella/commit/ef9745b11bf61889f377ed14b8d0e13c6755a55d))
* types move beside their users, and a row's writer is one ActorRef object ([#2028](https://github.com/cellajs/cella/issues/2028)) ([8953aad](https://github.com/cellajs/cella/commit/8953aad89526df5da1f4371714ac14d602779054))


### 🧹 Chores

* **alignments:** every app has the alignments before the squash, and six stay as examples ([#2030](https://github.com/cellajs/cella/issues/2030)) ([fb96627](https://github.com/cellajs/cella/commit/fb966271ded0904258e0bcbfccdbbf5bb38616ef))
* comments the sweeps left open say what the code does, and a second comment line gets a rule ([#2035](https://github.com/cellajs/cella/issues/2035)) ([ed69444](https://github.com/cellajs/cella/commit/ed69444a541454edc85017d3b5a3cd9cc63cd697))


### 🧪 Tests

* the upload and paste tests switch uploads on, which a new app's config leaves off ([#2039](https://github.com/cellajs/cella/issues/2039)) ([5f3cff0](https://github.com/cellajs/cella/commit/5f3cff0f929c375f242dd1d75cf735bf418f9cce))

## [0.52.0](https://github.com/cellajs/cella/compare/0.51.0...0.52.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* history tables are plain, and retention and the release verify run in TypeScript ([#2021](https://github.com/cellajs/cella/issues/2021))
* a release accepts the TEMP a provider gives the relay login ([#2025](https://github.com/cellajs/cella/issues/2025))
* props fold into the interface they belong to, and a nested channel requires its menu parent membership ([#2018](https://github.com/cellajs/cella/issues/2018))

### 🐞 Bug fixes

* a release accepts the TEMP a provider gives the relay login ([#2025](https://github.com/cellajs/cella/issues/2025)) ([b281678](https://github.com/cellajs/cella/commit/b281678c58c165f519ffc1a0e60c48bf34bd4996))


### 🔧 Small improvements

* **backend:** simpler backend scripts, and a mismatched Yjs key pair stops the boot ([#2019](https://github.com/cellajs/cella/issues/2019)) ([234ca05](https://github.com/cellajs/cella/commit/234ca052768c5eb50d4a6d26c5e5b49acdd6b4ba))
* history tables are plain, and retention and the release verify run in TypeScript ([#2021](https://github.com/cellajs/cella/issues/2021)) ([8dea029](https://github.com/cellajs/cella/commit/8dea0292e405cd6991991687abaf74a15e8f1efc))
* props fold into the interface they belong to, and a nested channel requires its menu parent membership ([#2018](https://github.com/cellajs/cella/issues/2018)) ([009a620](https://github.com/cellajs/cella/commit/009a62094a02ea52d46f233ddce92398de634365))


### 🏗️ Build & deps

* a pull request that changes access needs no access-change label ([#2022](https://github.com/cellajs/cella/issues/2022)) ([42128a1](https://github.com/cellajs/cella/commit/42128a133e573671d8c82d5c0115a2b8b571537b))

## [0.51.0](https://github.com/cellajs/cella/compare/0.50.0...0.51.0) (2026-12-09)


### ⚠ BREAKING CHANGES

* **deps:** Hono 5 and BlockNote 0.57.1, request spans keep their route names ([#2016](https://github.com/cellajs/cella/issues/2016))
* the deploy engine makes every database login, and a release revokes what it can and alters none ([#2015](https://github.com/cellajs/cella/issues/2015))
* a system admin acts in a tenant only as a member, through a join ([#2014](https://github.com/cellajs/cella/issues/2014))
* each service's code takes the words its docs page defines ([#2011](https://github.com/cellajs/cella/issues/2011))
* **query:** the query folder is lists, writes and sync, one sync cursor per organization, and offline edits fold when they are sent ([#2010](https://github.com/cellajs/cella/issues/2010))
* a confirm that deletes nothing is not drawn as a delete, a mail names its language, and a handoff spend, a user read and an LTI registration never skip their condition ([#2009](https://github.com/cellajs/cella/issues/2009))

### 🎉 New features

* **frontend:** the about page lists Tracy as an integration, after Scaleway ([#2017](https://github.com/cellajs/cella/issues/2017)) ([4f3dcb3](https://github.com/cellajs/cella/commit/4f3dcb32aaddf95f67524d416ad89c397016af10))


### 🐞 Bug fixes

* a confirm that deletes nothing is not drawn as a delete, a mail names its language, and a handoff spend, a user read and an LTI registration never skip their condition ([#2009](https://github.com/cellajs/cella/issues/2009)) ([d7dbebb](https://github.com/cellajs/cella/commit/d7dbebb78cbe722ad4b73acf30a1a17bb636ada8))
* **ci:** a closed pull request runs no CI job ([#2007](https://github.com/cellajs/cella/issues/2007)) ([2a7f019](https://github.com/cellajs/cella/commit/2a7f01965c48ac9bd0c988cc9fdb4b3977fac6eb))
* CodeQL reads no random token or cookie as a password hashed too fast ([#2012](https://github.com/cellajs/cella/issues/2012)) ([1433723](https://github.com/cellajs/cella/commit/14337230a1735eff1c9dc8a06b108190a9cb2924))
* **frontend:** TableBarShell draws a wide search again, its field's settings in one prop ([#2013](https://github.com/cellajs/cella/issues/2013)) ([cc812ea](https://github.com/cellajs/cella/commit/cc812eaad878590d507fdf00b9a4bfe168954225))
* the deploy engine makes every database login, and a release revokes what it can and alters none ([#2015](https://github.com/cellajs/cella/issues/2015)) ([0ec2fc5](https://github.com/cellajs/cella/commit/0ec2fc543a46f88f73b6d185e03a6679872b88dc))


### 🔧 Small improvements

* a system admin acts in a tenant only as a member, through a join ([#2014](https://github.com/cellajs/cella/issues/2014)) ([bde6833](https://github.com/cellajs/cella/commit/bde6833f02a2e1d4683f6bfecb233af80eb76a30))
* each service's code takes the words its docs page defines ([#2011](https://github.com/cellajs/cella/issues/2011)) ([94b75b4](https://github.com/cellajs/cella/commit/94b75b49ae06b552e4fbbcea43e518bbf8946fe1))
* **query:** the query folder is lists, writes and sync, one sync cursor per organization, and offline edits fold when they are sent ([#2010](https://github.com/cellajs/cella/issues/2010)) ([80d92de](https://github.com/cellajs/cella/commit/80d92defbfa3cc41251473acaee8afec22d237e8))


### 🏗️ Build & deps

* **deps:** Hono 5 and BlockNote 0.57.1, request spans keep their route names ([#2016](https://github.com/cellajs/cella/issues/2016)) ([8734c3c](https://github.com/cellajs/cella/commit/8734c3c84c726de1afaae076440b01f023c8eb42))


### 🧪 Tests

* **frontend:** the members bar story registers the organization query keys again ([#2020](https://github.com/cellajs/cella/issues/2020)) ([0f8554d](https://github.com/cellajs/cella/commit/0f8554daa97f9d986fbdec92daba735a7ab77e0a))

## [0.50.0](https://github.com/cellajs/cella/compare/0.49.0...0.50.0) (2026-12-08)


### ⚠ BREAKING CHANGES

* a channel's delete names no users, the digest cadence is a choice of radio cards, and three docs pages keep shorter scope lines ([#2005](https://github.com/cellajs/cella/issues/2005))
* the isolation review, built: the runtime role holds less, a read is one engine decision, and sharing is a link to one row ([#1999](https://github.com/cellajs/cella/issues/1999))
* the legal pages are a template module, a demo boots in memory, and channel and product mutations come from shared options ([#1998](https://github.com/cellajs/cella/issues/1998))
* a switched-off service needs none of its secrets, the current item's mark takes --indicator, and a column resize pins only its column ([#1997](https://github.com/cellajs/cella/issues/1997))
* **pwa:** a waiting release takes over by itself once no tab is in use ([#1996](https://github.com/cellajs/cella/issues/1996))
* **sync:** a channel row's update reaches its readers as channel.updated, with job spans, app totals and percentage column widths ([#1995](https://github.com/cellajs/cella/issues/1995))
* the database refuses a change of the columns that say what a row is ([#1994](https://github.com/cellajs/cella/issues/1994))
* an app has no style exceptions file, with @cellajs/cli 0.14.0 and dependency updates ([#1988](https://github.com/cellajs/cella/issues/1988))
* the brand lives in brand/, and pnpm cella brand writes what derives from it ([#1992](https://github.com/cellajs/cella/issues/1992))
* shared/src is laid out by subject, and a file one package reads lives in that package ([#1993](https://github.com/cellajs/cella/issues/1993))
* the nav bar's widths are Tailwind variables ([#1991](https://github.com/cellajs/cella/issues/1991))
* a product row answers without keywords, the search column only the server reads ([#1984](https://github.com/cellajs/cella/issues/1984))
* the page view is page.viewed by its event name, and a log record's ids leave under dotted names ([#1968](https://github.com/cellajs/cella/issues/1968))
* a range read answers the rows CDC has not stamped, and a brought-along organization membership ends with its holder's last membership below ([#1981](https://github.com/cellajs/cella/issues/1981))
* the template ships English only, and five unused keys go ([#1974](https://github.com/cellajs/cella/issues/1974))
* pnpm stop ends a whole dev stack, and the config, lens and boot checks match what they guard ([#1977](https://github.com/cellajs/cella/issues/1977))
* an export writes its tables as CSV without a writer hook, a document's bounds live in one file, and a failed row create shows one toast ([#1975](https://github.com/cellajs/cella/issues/1975))
* an app's locale files are common.app.json and error.app.json, each merged into its template file's namespace ([#1969](https://github.com/cellajs/cella/issues/1969))
* an app's styles are one stylesheet that imports the template's, and Tailwind variants are CSS ([#1966](https://github.com/cellajs/cella/issues/1966))
* the privacy page states retention in six sentences, over a folded schedule of ten rows ([#1965](https://github.com/cellajs/cella/issues/1965))
* request spans name the days a request counts on, and the browser sends page views ([#1961](https://github.com/cellajs/cella/issues/1961))
* a page is a page width, an aside and a content width, and AsideLayout splits it ([#1963](https://github.com/cellajs/cella/issues/1963))
* a channel exports as a zip that the server can store with its files, tables export CSV only, and a large paste becomes a file of its own type ([#1962](https://github.com/cellajs/cella/issues/1962))
* the main nav has no keyboard shortcuts outside the docs ([#1959](https://github.com/cellajs/cella/issues/1959))
* a file the app fills has .app. in its name, the CLI pins it by that name, and the pinned list is empty ([#1958](https://github.com/cellajs/cella/issues/1958))
* an activity records who wrote it, link cards, a generated retention schedule, a simpler LTI, and the open ends built ([#1953](https://github.com/cellajs/cella/issues/1953))
* user profiles are an option, has.userProfiles, on by default ([#1943](https://github.com/cellajs/cella/issues/1943))
* **backend:** the migrations and the backend build read four more app lists ([#1942](https://github.com/cellajs/cella/issues/1942))
* **deps:** @cellajs/cli 0.12.1, the deployment docs name each infra action by its command, and setup is called install ([#1934](https://github.com/cellajs/cella/issues/1934))
* the read scope is always one SQL predicate, the hierarchy has no relatedChannels, and the data grid loses what nothing uses ([#1936](https://github.com/cellajs/cella/issues/1936))
* **backend:** pnpm dev runs the migrate companion first, the API never migrates, and pnpm offline starts its packages through pnpm ([#1931](https://github.com/cellajs/cella/issues/1931))
* **attachment:** a file uploaded into an unpublished document is a draft only its uploader can read ([#1928](https://github.com/cellajs/cella/issues/1928))
* one tenant policy checks writes too, token hashes are keyed by DATA_HASH_SECRET, and a channel reference carries its tenant ([#1923](https://github.com/cellajs/cella/issues/1923))
* **infra:** the app describes its deployment in cella/infra/description.yml, which the engine checks against appConfig ([#1920](https://github.com/cellajs/cella/issues/1920))
* each service sizes its database pool, the suites run nightly on main, and a Postgres query traces inside a span ([#1919](https://github.com/cellajs/cella/issues/1919))
* **frontend:** offline is a mark on the menu button, the info panel reads offline as status unknown, and the docs strike switched-off operations ([#1918](https://github.com/cellajs/cella/issues/1918))
* **legal:** the privacy policy says what the browser and the servers send to monitoring ([#1917](https://github.com/cellajs/cella/issues/1917))
* **frontend:** the template counts no page views: onedollarstats leaves the about page, the frontend, its CSP and the privacy policy ([#1916](https://github.com/cellajs/cella/issues/1916))
* a channel arranges the tabs of the channels below it, and a narrower channel cannot show what a broader one hides ([#1914](https://github.com/cellajs/cella/issues/1914))
* **frontend:** the browser reports errors and sessions to a DSN in the Sentry envelope protocol, in place of Maple's SDK ([#1913](https://github.com/cellajs/cella/issues/1913))
* telemetry goes to the standard OTLP variables alone, every service reports its runtime, process and pool, and a request span names its tenant, organization and user ([#1907](https://github.com/cellajs/cella/issues/1907))
* **infra:** the deploy engine ships in @cellajs/cli, and infra/ keeps only the app's part ([#1905](https://github.com/cellajs/cella/issues/1905))

### 🎉 New features

* a channel arranges the tabs of the channels below it, and a narrower channel cannot show what a broader one hides ([#1914](https://github.com/cellajs/cella/issues/1914)) ([e6a4e1e](https://github.com/cellajs/cella/commit/e6a4e1e783ac3b41352cdaa6e83d0d60109ab6ea))
* a channel exports as a zip that the server can store with its files, tables export CSV only, and a large paste becomes a file of its own type ([#1962](https://github.com/cellajs/cella/issues/1962)) ([8adb263](https://github.com/cellajs/cella/commit/8adb263944d2a3aae621842b50db2610b6bba6fc))
* a page is a page width, an aside and a content width, and AsideLayout splits it ([#1963](https://github.com/cellajs/cella/issues/1963)) ([951031a](https://github.com/cellajs/cella/commit/951031a317deabd401c3f6af6f51ecdecc6ec966))
* a product row answers without keywords, the search column only the server reads ([#1984](https://github.com/cellajs/cella/issues/1984)) ([6262453](https://github.com/cellajs/cella/commit/6262453761417085d68ba4a2086f3e69ffe9aae0))
* a product row can be bound to one host row and read where that host reads ([#1986](https://github.com/cellajs/cella/issues/1986)) ([838b4df](https://github.com/cellajs/cella/commit/838b4dfde4411e3b46df7a8ee50e2088241f6578))
* a range read answers the rows CDC has not stamped, and a brought-along organization membership ends with its holder's last membership below ([#1981](https://github.com/cellajs/cella/issues/1981)) ([5deae0c](https://github.com/cellajs/cella/commit/5deae0cef55d586c473cc165a78501ae3be42b16))
* a switched-off service needs none of its secrets, the current item's mark takes --indicator, and a column resize pins only its column ([#1997](https://github.com/cellajs/cella/issues/1997)) ([713b79e](https://github.com/cellajs/cella/commit/713b79ee43322ab289cf873918c3182dad3919c1))
* an activity records who wrote it, link cards, a generated retention schedule, a simpler LTI, and the open ends built ([#1953](https://github.com/cellajs/cella/issues/1953)) ([b39cf44](https://github.com/cellajs/cella/commit/b39cf4470ee1879ae5b0147bf1683fc6270884d6))
* an app can name its nav bar's buttons in navigation.items ([#1944](https://github.com/cellajs/cella/issues/1944)) ([40f82f0](https://github.com/cellajs/cella/commit/40f82f0ad40a8c7ecbd582c232e208ecf638e13b))
* an app declares a worker of the backend's bundle once, and the template derives the rest ([#1946](https://github.com/cellajs/cella/issues/1946)) ([ec5b107](https://github.com/cellajs/cella/commit/ec5b10794ad2bb862d96a0fe852b516e1a8a2f50))
* **backend:** a module declares the cross-site requests the CSRF check admits ([#1950](https://github.com/cellajs/cella/issues/1950)) ([1118857](https://github.com/cellajs/cella/commit/11188579d32b64027645bcf49b9126964f0e8243))
* **backend:** a module declares the daemons the API and the jobs worker run for it ([#1949](https://github.com/cellajs/cella/issues/1949)) ([41a5085](https://github.com/cellajs/cella/commit/41a50850d18150ebd6721d5d4494b0a257d03383))
* **backend:** an app's variables and health components have files of their own ([#1941](https://github.com/cellajs/cella/issues/1941)) ([19c64a5](https://github.com/cellajs/cella/commit/19c64a571ebf576f6db465b48b9149c303c1815d))
* **backend:** the migrations and the backend build read four more app lists ([#1942](https://github.com/cellajs/cella/issues/1942)) ([56970c2](https://github.com/cellajs/cella/commit/56970c209f98a57b1aa3b5961931a490bb9ce139))
* development reports to the config's DSN when the machine names none, and a portless localhost DSN takes the app's origin ([#1915](https://github.com/cellajs/cella/issues/1915)) ([375aa5e](https://github.com/cellajs/cella/commit/375aa5e4a67220b3ce4dbfd91cce63d26f5911bd))
* **frontend:** a list hands the search field its own word syntax and classes, and a typed suggestion names its filter ([#1947](https://github.com/cellajs/cella/issues/1947)) ([471cf3b](https://github.com/cellajs/cella/commit/471cf3b59224c0ae4f0652ea08d331c3b432faa9))
* **frontend:** a match scope paints with the fold its terms were folded with ([#1948](https://github.com/cellajs/cella/issues/1948)) ([b40a54d](https://github.com/cellajs/cella/commit/b40a54de77c0c6ebbe9798d93bc594072477c682))
* **frontend:** a page header drawn as one line, chosen in `theme.pageHeader` ([#1945](https://github.com/cellajs/cella/issues/1945)) ([04b5a1b](https://github.com/cellajs/cella/commit/04b5a1bfc706b7f7ab16442dbba5e2392e0b7668))
* **frontend:** offline is a mark on the menu button, the info panel reads offline as status unknown, and the docs strike switched-off operations ([#1918](https://github.com/cellajs/cella/issues/1918)) ([19077e6](https://github.com/cellajs/cella/commit/19077e636484eadd9eb04a05abfc81d03fe94cf7))
* **frontend:** the browser reports errors and sessions to a DSN in the Sentry envelope protocol, in place of Maple's SDK ([#1913](https://github.com/cellajs/cella/issues/1913)) ([ea914e7](https://github.com/cellajs/cella/commit/ea914e7eaf37d0c65dcb863a961a723bbdf9dc44))
* **frontend:** the template counts no page views: onedollarstats leaves the about page, the frontend, its CSP and the privacy policy ([#1916](https://github.com/cellajs/cella/issues/1916)) ([eb622cd](https://github.com/cellajs/cella/commit/eb622cdd5c5214147f2a6aa3893ad104b3299b93))
* **hierarchy:** a channel names the role people start at apart from its least privileged role ([#1908](https://github.com/cellajs/cella/issues/1908)) ([3c521f4](https://github.com/cellajs/cella/commit/3c521f46036e7e12794d1cb8b7261f53604ae54b))
* **infra:** the app describes its deployment in cella/infra/description.yml, which the engine checks against appConfig ([#1920](https://github.com/cellajs/cella/issues/1920)) ([f2f5a8e](https://github.com/cellajs/cella/commit/f2f5a8edf40b9874b6957aa7cdbadc8a5e03b450))
* **infra:** the deploy engine ships in @cellajs/cli, and infra/ keeps only the app's part ([#1905](https://github.com/cellajs/cella/issues/1905)) ([05c846a](https://github.com/cellajs/cella/commit/05c846a088bc53e359c869c91ff4eb66392c292c))
* **pwa:** a waiting release takes over by itself once no tab is in use ([#1996](https://github.com/cellajs/cella/issues/1996)) ([4f860e7](https://github.com/cellajs/cella/commit/4f860e7f2010bca3b1f4a1af457747daefae25ab))
* request spans name the days a request counts on, and the browser sends page views ([#1961](https://github.com/cellajs/cella/issues/1961)) ([fdce91c](https://github.com/cellajs/cella/commit/fdce91c36913ef99bccf2880269a5c7f2b5333e0))
* **routes:** a route may name several scopes ([#1921](https://github.com/cellajs/cella/issues/1921)) ([86f833b](https://github.com/cellajs/cella/commit/86f833beb59cb7360dd21464b0f49d99fa3a8c8e))
* **seed:** the seeded admin keeps its passkey and authenticator app across reseeds, and a minted agent session is a system admin again ([#2002](https://github.com/cellajs/cella/issues/2002)) ([07a2165](https://github.com/cellajs/cella/commit/07a21658f9ba619a837740bc4fa4725665af2e48))
* **sync:** a channel row's update reaches its readers as channel.updated, with job spans, app totals and percentage column widths ([#1995](https://github.com/cellajs/cella/issues/1995)) ([7499814](https://github.com/cellajs/cella/commit/74998146d4211ce20b56c7c3c89661a2fcbd0ec3))
* telemetry goes to the standard OTLP variables alone, every service reports its runtime, process and pool, and a request span names its tenant, organization and user ([#1907](https://github.com/cellajs/cella/issues/1907)) ([23a0be2](https://github.com/cellajs/cella/commit/23a0be2a7aa3d9b7cda8577a12dc352713ac0823))
* the brand lives in brand/, and pnpm cella brand writes what derives from it ([#1992](https://github.com/cellajs/cella/issues/1992)) ([d3644da](https://github.com/cellajs/cella/commit/d3644daeb64e10146b01a4fcb8a4740fb83e3326))
* the database refuses a change of the columns that say what a row is ([#1994](https://github.com/cellajs/cella/issues/1994)) ([3979572](https://github.com/cellajs/cella/commit/39795725f9e8202cd3832c4cd813301817a48ed3))
* the isolation review, built: the runtime role holds less, a read is one engine decision, and sharing is a link to one row ([#1999](https://github.com/cellajs/cella/issues/1999)) ([7c8a2a2](https://github.com/cellajs/cella/commit/7c8a2a29938c76b45841bb971138b64a936e816b))
* the legal pages are a template module, a demo boots in memory, and channel and product mutations come from shared options ([#1998](https://github.com/cellajs/cella/issues/1998)) ([ee57e40](https://github.com/cellajs/cella/commit/ee57e40dbab3476d809b158cf0b41b17ee2d872b))
* the main nav has no keyboard shortcuts outside the docs ([#1959](https://github.com/cellajs/cella/issues/1959)) ([30c9113](https://github.com/cellajs/cella/commit/30c91135944b4a2ea0246e4aa4cb251c52df3cd8))
* the page view is page.viewed by its event name, and a log record's ids leave under dotted names ([#1968](https://github.com/cellajs/cella/issues/1968)) ([57d6973](https://github.com/cellajs/cella/commit/57d69733a829a7f5ed34db32b98e7a13733368ff))
* the privacy page states retention in six sentences, over a folded schedule of ten rows ([#1965](https://github.com/cellajs/cella/issues/1965)) ([ea31bd5](https://github.com/cellajs/cella/commit/ea31bd588785951e06eb8640f34e6396cd061ae5))
* the template ships English only, and five unused keys go ([#1974](https://github.com/cellajs/cella/issues/1974)) ([eda1d4d](https://github.com/cellajs/cella/commit/eda1d4d9d3dfd71f887097e8c0a153ed5aec052c))
* three small places an app fills: the form width, retention steps and its secret columns ([#1951](https://github.com/cellajs/cella/issues/1951)) ([d2cdb17](https://github.com/cellajs/cella/commit/d2cdb175e5295dbc760ed5bca43e3e8d472670c8))
* user profiles are an option, has.userProfiles, on by default ([#1943](https://github.com/cellajs/cella/issues/1943)) ([cc0a73b](https://github.com/cellajs/cella/commit/cc0a73b67d6123f5331b421cbd5042cd9ffeedf8))
* **yjs:** a module can close collaborative editing of a row its user may still update ([#1929](https://github.com/cellajs/cella/issues/1929)) ([a73bb90](https://github.com/cellajs/cella/commit/a73bb909775aa11c93972d5b1ddeaa570c99fe59))


### 🐞 Bug fixes

* a probe with an unknown status is unhealthy, stored values are checked on read, and section links show on touch ([#1935](https://github.com/cellajs/cella/issues/1935)) ([e47bb25](https://github.com/cellajs/cella/commit/e47bb25e00913126b9b81b7da78d11d9e4b74a5e))
* a request makes one server span, the routed one ([#1980](https://github.com/cellajs/cella/issues/1980)) ([c5b215e](https://github.com/cellajs/cella/commit/c5b215ee9b69918e4b7d03e1fc4afdcbfee7a383))
* **alignments:** link-cards and privacy-retention-table steps fit an app, and knip gives an app no configuration hint ([#1957](https://github.com/cellajs/cella/issues/1957)) ([2ec4a2a](https://github.com/cellajs/cella/commit/2ec4a2a76c42d5f96e93bdeaa47efcc3b5467f82))
* an open ghost or quiet button keeps its hover fill, and two upgrade skills cover what raak hit ([#1979](https://github.com/cellajs/cella/issues/1979)) ([3acedd3](https://github.com/cellajs/cella/commit/3acedd36f416b90e060a0fa198b0ba6a38130b88))
* **attachment:** a file uploaded into an unpublished document is a draft only its uploader can read ([#1928](https://github.com/cellajs/cella/issues/1928)) ([74d5878](https://github.com/cellajs/cella/commit/74d58784840fa14036ec5fe56542b4e639c0d47f))
* **attachment:** a share link to a private file unfurls with nothing of the file or its channel ([#1924](https://github.com/cellajs/cella/issues/1924)) ([16c6d6f](https://github.com/cellajs/cella/commit/16c6d6f9c5fa383cd66281f83662a10a9a0d07f8))
* **attachments:** a file uploads once, whether the upload service runs during its upload or in two tabs ([#1960](https://github.com/cellajs/cella/issues/1960)) ([1d0e4ee](https://github.com/cellajs/cella/commit/1d0e4eea219e26f12a9d409b0c27e4e42487eac9))
* **cdc:** an activity names no actor for a server-driven update or a hard delete ([#1922](https://github.com/cellajs/cella/issues/1922)) ([a045f48](https://github.com/cellajs/cella/commit/a045f4853bad9092d75bffc8d2bc15da98603f4a))
* code in an exported table cell stays code, and a pasted HTML title names its file with entities decoded ([#1983](https://github.com/cellajs/cella/issues/1983)) ([7d06fcb](https://github.com/cellajs/cella/commit/7d06fcbbd7f8b82eb80c486a4c31c22c2268fb1d))
* data-grid checkboxes, the archived and draft banners and the request emails take whole translated texts ([#1971](https://github.com/cellajs/cella/issues/1971)) ([c697858](https://github.com/cellajs/cella/commit/c697858ccb82edb7a71130fc2f4645a0f01a7eb2))
* **db:** a database that cannot be reached answers a retryable 503, and a frozen one ends a request at the client's deadline ([#1926](https://github.com/cellajs/cella/issues/1926)) ([d84b785](https://github.com/cellajs/cella/commit/d84b7850b5a0c4aaefffe85bbfa5ab586b9d2b7a))
* **docker:** the service images copy infra/package.json, which the root links for @cellajs/cli's peer ([#1911](https://github.com/cellajs/cella/issues/1911)) ([50d5101](https://github.com/cellajs/cella/commit/50d510163ecd298176bbef7a8e390a9c196d134b))
* docs corrections from the open ends, a version in the Yjs tab channel name, and CDC figures from typing only ([#1937](https://github.com/cellajs/cella/issues/1937)) ([9526339](https://github.com/cellajs/cella/commit/9526339e6ca3b30474de72e8a515d7e368bf75f7))
* each service sizes its database pool, the suites run nightly on main, and a Postgres query traces inside a span ([#1919](https://github.com/cellajs/cella/issues/1919)) ([3f18c53](https://github.com/cellajs/cella/commit/3f18c53f18444a06007f23941b0ca8511bb4c97e))
* **frontend:** a data grid with estimated row heights keeps its row template ([#1938](https://github.com/cellajs/cella/issues/1938)) ([fb930f3](https://github.com/cellajs/cella/commit/fb930f37d59703b622dc02a5a7bcc45dfb748e28))
* **frontend:** a tree table is a treegrid whose rows name their level ([#1927](https://github.com/cellajs/cella/issues/1927)) ([00e00d4](https://github.com/cellajs/cella/commit/00e00d42d912e1ac8b3933e282806365ae156ac2))
* increased contrast raises the glass edge, and the boot check starts every service of the backend's bundle ([#1940](https://github.com/cellajs/cella/issues/1940)) ([b94e0dc](https://github.com/cellajs/cella/commit/b94e0dc49afa5aa16a46ed5c1e76e3f48475f2bf))
* **infra:** an apply grants a database role only when it holds no privilege, and each side-effects migration revokes the runtime role's grants before it grants its classes ([#1903](https://github.com/cellajs/cella/issues/1903)) ([4a75bc5](https://github.com/cellajs/cella/commit/4a75bc5443e72a46342b0c6f3099e73fe5d50563))
* killports ends each process once, and saving a published host's description publishes its draft files ([#1939](https://github.com/cellajs/cella/issues/1939)) ([bd8798a](https://github.com/cellajs/cella/commit/bd8798aaeb54e9a807fc5a86b7fdfa3952d0e128))
* **legal:** the privacy policy says what the browser and the servers send to monitoring ([#1917](https://github.com/cellajs/cella/issues/1917)) ([aa89ac4](https://github.com/cellajs/cella/commit/aa89ac4570321b42725188ed8a8035f872edba4f))
* **lti:** the brought-along role check runs at API boot, and judges an app's map only when a mode of the app turns lti on ([#1909](https://github.com/cellajs/cella/issues/1909)) ([52a253c](https://github.com/cellajs/cella/commit/52a253c840c89fc81eb87c732fa20a9ac69197e4))
* one tenant policy checks writes too, token hashes are keyed by DATA_HASH_SECRET, and a channel reference carries its tenant ([#1923](https://github.com/cellajs/cella/issues/1923)) ([9111591](https://github.com/cellajs/cella/commit/91115917fea1ead595a5099ff58912b242a34706))
* package scripts run in cmd.exe, pnpm check typechecks every package there, and tsperf keeps the build cache ([#1932](https://github.com/cellajs/cella/issues/1932)) ([9556ea9](https://github.com/cellajs/cella/commit/9556ea9b2095a5b559168f5ad4fd1e511e63e6cc))
* **storybook:** the vitest setup file leaves the project annotations to the addon ([#2006](https://github.com/cellajs/cella/issues/2006)) ([69f817d](https://github.com/cellajs/cella/commit/69f817dc6a7e05656630012c309cbf6be2e4ca41))
* ten template defects, among them a frozen form draft, RLS policies lost in a partition conversion, a boot check that failed with yjs off and an activities index without its subject ([#1906](https://github.com/cellajs/cella/issues/1906)) ([4615a18](https://github.com/cellajs/cella/commit/4615a1801c1d76c926eb311ee90c6242381326ed))
* **test:** the auth boundary names the API's boot check of the lti role map as its one flow import ([#1912](https://github.com/cellajs/cella/issues/1912)) ([8e49556](https://github.com/cellajs/cella/commit/8e4955628e05cb5c734b461b13708aaa80a00d79))
* the CDC setup check accepts wal_level replica on Postgres 19, where the first logical slot raises it to logical ([#1973](https://github.com/cellajs/cella/issues/1973)) ([db46762](https://github.com/cellajs/cella/commit/db467626cd75e37b9a78c860c13b24e341047800))
* the slash menu keeps its scroll while its editor re-renders, and an app arranges its items in slash-menu.app.ts ([#1982](https://github.com/cellajs/cella/issues/1982)) ([8af25c0](https://github.com/cellajs/cella/commit/8af25c06304f6357c858564555e5223c4aa0bb4b))
* the team's email of a request keeps the message's line breaks ([#1985](https://github.com/cellajs/cella/issues/1985)) ([c0752b9](https://github.com/cellajs/cella/commit/c0752b90823143baf1ca2726d635fff966034149))
* the upload note is one label per restriction, and two docs keys that repeated a plain key go ([#1976](https://github.com/cellajs/cella/issues/1976)) ([57e6caa](https://github.com/cellajs/cella/commit/57e6caafe7d335dfec2a1eba7d4643eb14f01bf0))
* thirteen template defects, among them a long list search that shows the error page, Drizzle Studio's port in a service block and a CSP that allows the hosts of switched-off features ([#1925](https://github.com/cellajs/cella/issues/1925)) ([039900f](https://github.com/cellajs/cella/commit/039900fbea1475daf1d64789c5cb8e1ea67fa7af))


### 🔧 Small improvements

* a channel's delete names no users, the digest cadence is a choice of radio cards, and three docs pages keep shorter scope lines ([#2005](https://github.com/cellajs/cella/issues/2005)) ([cec07ea](https://github.com/cellajs/cella/commit/cec07ea384abb4a38e82514784965eefd9185d7f))
* a file the app fills has .app. in its name, the CLI pins it by that name, and the pinned list is empty ([#1958](https://github.com/cellajs/cella/issues/1958)) ([e1eea4b](https://github.com/cellajs/cella/commit/e1eea4bff4375e322858eae0b5603d260a8cca54))
* an app has no style exceptions file, with @cellajs/cli 0.14.0 and dependency updates ([#1988](https://github.com/cellajs/cella/issues/1988)) ([eed0455](https://github.com/cellajs/cella/commit/eed04557bb1e0244c92de3c389e41f73a929cacb))
* an app's locale files are common.app.json and error.app.json, each merged into its template file's namespace ([#1969](https://github.com/cellajs/cella/issues/1969)) ([895a7cd](https://github.com/cellajs/cella/commit/895a7cdbec87837de8868b16b685b7a2d2381d1e))
* an app's styles are one stylesheet that imports the template's, and Tailwind variants are CSS ([#1966](https://github.com/cellajs/cella/issues/1966)) ([80b3671](https://github.com/cellajs/cella/commit/80b3671d8add89cc0ab1838724b964b624ee2c58))
* an export writes its tables as CSV without a writer hook, a document's bounds live in one file, and a failed row create shows one toast ([#1975](https://github.com/cellajs/cella/issues/1975)) ([76b6e54](https://github.com/cellajs/cella/commit/76b6e5453c68c7794dc52db8d0427efa2cb7332f))
* **backend:** pnpm dev runs the migrate companion first, the API never migrates, and pnpm offline starts its packages through pnpm ([#1931](https://github.com/cellajs/cella/issues/1931)) ([0c91586](https://github.com/cellajs/cella/commit/0c91586026de32ddffc893d01ebc2ec999621682))
* **infra:** engine code reads the app's config by package name, and callers run infra tasks by script name ([#1900](https://github.com/cellajs/cella/issues/1900)) ([4e96612](https://github.com/cellajs/cella/commit/4e966121b23def553c03f6d128ec418b298fbb95))
* pnpm stop ends a whole dev stack, and the config, lens and boot checks match what they guard ([#1977](https://github.com/cellajs/cella/issues/1977)) ([2c35a3e](https://github.com/cellajs/cella/commit/2c35a3e04c923d4f00bb420ac82e94a0fb5b2c64))
* shared/src is laid out by subject, and a file one package reads lives in that package ([#1993](https://github.com/cellajs/cella/issues/1993)) ([9491785](https://github.com/cellajs/cella/commit/949178537d4a525f4974c1b3f37b0a83c48b466b))
* the nav bar's widths are Tailwind variables ([#1991](https://github.com/cellajs/cella/issues/1991)) ([e28e304](https://github.com/cellajs/cella/commit/e28e304bacad23c43b1a4a7b36e2f7412dfe2346))
* the read scope is always one SQL predicate, the hierarchy has no relatedChannels, and the data grid loses what nothing uses ([#1936](https://github.com/cellajs/cella/issues/1936)) ([53e33ae](https://github.com/cellajs/cella/commit/53e33aedc13ee75a3de70f010e7ddeff633dceee))


### 📖 Documentation

* .app. marks only a file the template reads and an app fills, and an app's own files keep plain names ([#1964](https://github.com/cellajs/cella/issues/1964)) ([0685c0f](https://github.com/cellajs/cella/commit/0685c0fab2b782bae44c95ced7dd75fa679bd793))
* a deployed process is a service called by its name, and /about lists the open standards the template follows ([#1930](https://github.com/cellajs/cella/issues/1930)) ([6518e41](https://github.com/cellajs/cella/commit/6518e41d238b0168527dc0938f14f09a0c1729e3))
* a finished plan names what it left undone in its archive line, and no ledger collects leftovers ([#1972](https://github.com/cellajs/cella/issues/1972)) ([858f0fe](https://github.com/cellajs/cella/commit/858f0fea312a44882efbe105fe8b31ea38aa7d98))
* **alignments:** export-list-reads asks for an exact total only where the list route estimates it ([#1978](https://github.com/cellajs/cella/issues/1978)) ([ec12e1a](https://github.com/cellajs/cella/commit/ec12e1a948a79bbe8d25d80ebcb4eb9c6c64ee1b))
* **infra:** an app keeps its own deployment lines in cella/infra/description.app.yml ([#1956](https://github.com/cellajs/cella/issues/1956)) ([19acc8f](https://github.com/cellajs/cella/commit/19acc8f79408e98be5a37e00dec286d1e6cdacb9))
* the locales README keeps what the repo does not show ([#1990](https://github.com/cellajs/cella/issues/1990)) ([aade13b](https://github.com/cellajs/cella/commit/aade13b027c1fb9b8fc9240634958c71bbb54540))


### 🧹 Chores

* **backend:** trim and reword the comments in backend ([#2003](https://github.com/cellajs/cella/issues/2003)) ([c9e490c](https://github.com/cellajs/cella/commit/c9e490cbed363d27aa79054a7371129b8b8e8e99))
* cella-cli 0.14.2, the running client is a release, and stories wait for rows that fade in ([#2001](https://github.com/cellajs/cella/issues/2001)) ([7e7a077](https://github.com/cellajs/cella/commit/7e7a07719424b7a7cd271b801b35e4e2ff68034f))
* dependency bumps on a deduped lockfile, the jobs service's uploads key, and two small UI options ([#1967](https://github.com/cellajs/cella/issues/1967)) ([5796051](https://github.com/cellajs/cella/commit/579605177b0b74dd82fba3461f4e8cb641c49f94))
* **deps:** @cellajs/cli 0.12.1, the deployment docs name each infra action by its command, and setup is called install ([#1934](https://github.com/cellajs/cella/issues/1934)) ([2f3dc1c](https://github.com/cellajs/cella/commit/2f3dc1cde2d1ae54af26e66a606ef0d80d328725))
* **deps:** @cellajs/cli 0.13.0 and Vite 8.4, and the spec drops its AEP resource annotations ([#1955](https://github.com/cellajs/cella/issues/1955)) ([7edaf8b](https://github.com/cellajs/cella/commit/7edaf8b94cc2a3e193d05e8ce05cf51449cbca83))
* **deps:** @cellajs/cli 0.9.1, whose release check fails a release PR that owes an apply ([#1910](https://github.com/cellajs/cella/issues/1910)) ([ebd7e4a](https://github.com/cellajs/cella/commit/ebd7e4aa04d35d67fd58bf50e492aa7b87bf3fc5))
* **frontend:** a module's on-demand/ folder stays out of its boot chunk ([#1952](https://github.com/cellajs/cella/issues/1952)) ([58ffc11](https://github.com/cellajs/cella/commit/58ffc11fd742202512fd76dac628f237b5a20e1e))
* **frontend:** trim and reword the comments in frontend/src ([#2000](https://github.com/cellajs/cella/issues/2000)) ([fd07709](https://github.com/cellajs/cella/commit/fd0770996d63318ceb915223bdb1b0a2403f866a))
* the align skills follow CLI 0.13, the access probe calls getUser and listOrganizations, and the pre-move infra lines go ([#1970](https://github.com/cellajs/cella/issues/1970)) ([2bf2906](https://github.com/cellajs/cella/commit/2bf29068b7ffa585a019deeecbf2388fe56b2be5))
* the root scripts drop clean, test:core and cella, and ts and tsperf cover every package ([#1989](https://github.com/cellajs/cella/issues/1989)) ([564fe6c](https://github.com/cellajs/cella/commit/564fe6cc4ac510d6b7914276edab32aac5a669b0))
* trim and reword the comments outside frontend/src and backend ([#2004](https://github.com/cellajs/cella/issues/2004)) ([a1bdaa0](https://github.com/cellajs/cella/commit/a1bdaa0aac97aeeb886d753739fddf8a0f6a0d06))

## [0.49.0](https://github.com/cellajs/cella/compare/0.48.0...0.49.0) (2026-11-25)


### ⚠ BREAKING CHANGES

* **deps:** drizzle 1.0.0-rc.6 reads snapshot format 10 and returns dates from raw queries, and the OAuth server boots on oidc-provider 9.15 ([#1897](https://github.com/cellajs/cella/issues/1897))
* an app switches a product off in its config: its routes answer 404, the docs mark them off and MCP lists no tool for it ([#1895](https://github.com/cellajs/cella/issues/1895))
* **infra:** a lease that tells its holders apart and ends on time, Scaleway calls that retry, one observer key file a machine, and a protected database ([#1894](https://github.com/cellajs/cella/issues/1894))
* **lti:** a launch opens its channel and no more, a slug longer than an id can be read by slug, and eight small fixes ([#1892](https://github.com/cellajs/cella/issues/1892))
* **lti:** an embedded session belongs to one frame, launch state stays in the frame's own storage, and an Add button on the tab bar switches an LTI tool's tab on ([#1891](https://github.com/cellajs/cella/issues/1891))
* **lti:** the LTI tool fits Canvas and every deployment, a launch is bound to the browser that started it, roles follow the standard alone, and a member list ends what it no longer holds ([#1890](https://github.com/cellajs/cella/issues/1890))
* **tenants:** a new tenant follows the running config, an update stores only what it changes, and a cap of 0 stored before deny by default keeps its meaning ([#1889](https://github.com/cellajs/cella/issues/1889))
* deny by default where an omitted value granted access ([#1888](https://github.com/cellajs/cella/issues/1888))
* **lti:** a tab launches as its own channel for an audience, roles come from membership, and an admin chooses where an LTI tool is placed ([#1886](https://github.com/cellajs/cella/issues/1886))
* LTI course members by Names and Roles, a key per connection, identities per tenant, and LTI tools in the Tabs card ([#1884](https://github.com/cellajs/cella/issues/1884))
* an installed LTI tool reads course members through the platform's API, and an LTI tool imports them ([#1883](https://github.com/cellajs/cella/issues/1883))
* LTI 1.3 in both roles: an app registers and launches LTI tools, and is registered and launched as one ([#1882](https://github.com/cellajs/cella/issues/1882))
* a role's policy decides whom a member sees, through the permission engine ([#1881](https://github.com/cellajs/cella/issues/1881))
* the service images keep their code read-only to the process, copy only what runs, and drop every Linux capability ([#1879](https://github.com/cellajs/cella/issues/1879))
* the template's docs live in cella/docs/, its security policy in .github/ ([#1876](https://github.com/cellajs/cella/issues/1876))
* a query past its stale time refetches when a reader mounts ([#1875](https://github.com/cellajs/cella/issues/1875))
* a channel is channelId and channelType everywhere, lists sort by orderBy in the URL, avatars take the row ([#1873](https://github.com/cellajs/cella/issues/1873))
* files take numbered share links /{code}/a7 that unfurl over a picture of their kind, and a copied document keeps todos, captions and table headers ([#1868](https://github.com/cellajs/cella/issues/1868))
* a stream whose client left never registers, the API routes each request once and compresses above a real threshold ([#1864](https://github.com/cellajs/cella/issues/1864))

### 🎉 New features

* a role's policy decides whom a member sees, through the permission engine ([#1881](https://github.com/cellajs/cella/issues/1881)) ([a957554](https://github.com/cellajs/cella/commit/a95755442c85355f277b9bf67d99e219df299585))
* a slim table header shows its column's icon, the align skill reads an upgrade's reference-module commits, and search chips can cut long names short ([#1862](https://github.com/cellajs/cella/issues/1862)) ([8e9111d](https://github.com/cellajs/cella/commit/8e9111df1dc5cfc6b04a773e694df40ef0cf39b1))
* an app switches a product off in its config: its routes answer 404, the docs mark them off and MCP lists no tool for it ([#1895](https://github.com/cellajs/cella/issues/1895)) ([5208437](https://github.com/cellajs/cella/commit/520843729d36e00ce9eb417013523245f6e0fea5))
* an installed LTI tool reads course members through the platform's API, and an LTI tool imports them ([#1883](https://github.com/cellajs/cella/issues/1883)) ([20246e4](https://github.com/cellajs/cella/commit/20246e4e2f2cf8368ad34b7650ce03f5a0ddee9f))
* deny by default where an omitted value granted access ([#1888](https://github.com/cellajs/cella/issues/1888)) ([229a324](https://github.com/cellajs/cella/commit/229a3249e8c51d9886645f25b2ce8f2c77c9117d))
* files take numbered share links /{code}/a7 that unfurl over a picture of their kind, and a copied document keeps todos, captions and table headers ([#1868](https://github.com/cellajs/cella/issues/1868)) ([2af100b](https://github.com/cellajs/cella/commit/2af100bd03344f39204edc8d6af17770edcb4fd5))
* **frontend:** docs paths shorten their tenant and organization segments, the archived banner is a flat band, and a hover-opened popover gets no cut-text title ([#1896](https://github.com/cellajs/cella/issues/1896)) ([017c457](https://github.com/cellajs/cella/commit/017c457834593db38e465cc1ceb7fb2bf67401f6))
* **infra:** pick lists end in a Back row, the menu reads the stack while an action's output waits, and the CLI moves to 0.8.3 ([#1867](https://github.com/cellajs/cella/issues/1867)) ([6264324](https://github.com/cellajs/cella/commit/6264324661e4ef683f371aca5b405e4080d3e82d))
* **infra:** the More pick shows a phrase beside each action with rules between its sections, and no menu prints a stray blank line ([#1861](https://github.com/cellajs/cella/issues/1861)) ([1ff24eb](https://github.com/cellajs/cella/commit/1ff24ebd7628e3b7196ccbb83f5080b7a1583977))
* LTI 1.3 in both roles: an app registers and launches LTI tools, and is registered and launched as one ([#1882](https://github.com/cellajs/cella/issues/1882)) ([3fc9613](https://github.com/cellajs/cella/commit/3fc9613fe41112d9dbad7ccaa9faa15a986f508f))
* LTI course members by Names and Roles, a key per connection, identities per tenant, and LTI tools in the Tabs card ([#1884](https://github.com/cellajs/cella/issues/1884)) ([a9fa460](https://github.com/cellajs/cella/commit/a9fa46053e25999005d89e859adc7b97b8877cef))
* **lti:** a refused registration says why, an LTI tool can be deleted, and no text says channel ([#1885](https://github.com/cellajs/cella/issues/1885)) ([04c2b04](https://github.com/cellajs/cella/commit/04c2b040ce98abbbbc57ceaf8166182788cf40f9))
* **lti:** a tab launches as its own channel for an audience, roles come from membership, and an admin chooses where an LTI tool is placed ([#1886](https://github.com/cellajs/cella/issues/1886)) ([09fb08e](https://github.com/cellajs/cella/commit/09fb08e6294e24530ade9fb2f3bd0678d9b64770))
* **lti:** an embedded session belongs to one frame, launch state stays in the frame's own storage, and an Add button on the tab bar switches an LTI tool's tab on ([#1891](https://github.com/cellajs/cella/issues/1891)) ([596103e](https://github.com/cellajs/cella/commit/596103e754067b2c70a59e7e6829ed92504f2322))
* **lti:** the LTI tool fits Canvas and every deployment, a launch is bound to the browser that started it, roles follow the standard alone, and a member list ends what it no longer holds ([#1890](https://github.com/cellajs/cella/issues/1890)) ([73ffc6c](https://github.com/cellajs/cella/commit/73ffc6cc982c70d4d4672b856158f3df2be83fa1))
* **oauth:** signing keys rotate on a schedule, and the authorization server takes the new signer without a restart ([#1878](https://github.com/cellajs/cella/issues/1878)) ([46cade8](https://github.com/cellajs/cella/commit/46cade8bbb6e368e950f64e9842e6d38851419f9))
* **pentest:** the probe signs in a member with the least role and accepts two ZAP findings, and the security review takes an intake of OWASP cheat sheets and peer advisories ([#1898](https://github.com/cellajs/cella/issues/1898)) ([846f8df](https://github.com/cellajs/cella/commit/846f8df1796ed1b4981532850e65440b8a3058cb))


### 🐞 Bug fixes

* a query past its stale time refetches when a reader mounts ([#1875](https://github.com/cellajs/cella/issues/1875)) ([2849ebf](https://github.com/cellajs/cella/commit/2849ebf2cfb9c904fdad833d7ac8ac432fb7ca2d))
* a stream whose client left never registers, the API routes each request once and compresses above a real threshold ([#1864](https://github.com/cellajs/cella/issues/1864)) ([c981c7e](https://github.com/cellajs/cella/commit/c981c7e1b9c83bc5253b9d78e1bcffef8f6d6e63))
* **bench:** a scenario's description says what it asks, without its name again ([#1869](https://github.com/cellajs/cella/issues/1869)) ([06b2102](https://github.com/cellajs/cella/commit/06b210253b411a4f9148187d21a04fb80e02fb98))
* **frontend:** a hide, mute or reorder of my memberships survives an older read that lands after it ([#1874](https://github.com/cellajs/cella/issues/1874)) ([193a03f](https://github.com/cellajs/cella/commit/193a03f9156928f5d01a46bff4bba3bee8c7c5d5))
* **frontend:** queries keep the data they have when a refetch fails, and tables keep their rows while a search loads ([#1871](https://github.com/cellajs/cella/issues/1871)) ([ba1ac09](https://github.com/cellajs/cella/commit/ba1ac09167877cd5ef361404fa0b312cc14ee74b))
* **infra:** a lease that tells its holders apart and ends on time, Scaleway calls that retry, one observer key file a machine, and a protected database ([#1894](https://github.com/cellajs/cella/issues/1894)) ([4a352a8](https://github.com/cellajs/cella/commit/4a352a8fa6d4d2a16f145dc9d16beacbae9ffcea))
* **infra:** a value set in Env vars & secrets reaches the machines with the deploy it offers ([#1887](https://github.com/cellajs/cella/issues/1887)) ([e0689d7](https://github.com/cellajs/cella/commit/e0689d73d1d1f88c0b0d2c86e6227d69042f9a35))
* **infra:** every infra action converges when run again after a failure ([#1860](https://github.com/cellajs/cella/issues/1860)) ([4df05fd](https://github.com/cellajs/cella/commit/4df05fd79795b7d98ca5928bcf6ab7b4e3ae97fa))
* **lti:** a launch opens its channel and no more, a slug longer than an id can be read by slug, and eight small fixes ([#1892](https://github.com/cellajs/cella/issues/1892)) ([fa0673c](https://github.com/cellajs/cella/commit/fa0673ccece9f18e108b9bb1bbe9c0cb74ad198d))
* **skills:** the offline check's cold and nouser checks reopen a page that renders from the device ([#1880](https://github.com/cellajs/cella/issues/1880)) ([b2427d0](https://github.com/cellajs/cella/commit/b2427d0efece8e5c0c20e171cf48f35eb7f789b5))
* **tenants:** a new tenant follows the running config, an update stores only what it changes, and a cap of 0 stored before deny by default keeps its meaning ([#1889](https://github.com/cellajs/cella/issues/1889)) ([9b56ec2](https://github.com/cellajs/cella/commit/9b56ec2a64b1df96d4265b3c9a9e0ac904a90c53))
* **tests:** three suites hold in an app whose least organization role reads no attachment and is no channel role ([#1893](https://github.com/cellajs/cella/issues/1893)) ([f276205](https://github.com/cellajs/cella/commit/f276205fb1c5d390c3b4abb8e4381014f962af25))
* the app finds out it is offline sooner, boots offline with nothing cached, recovers on reconnect, and saves offline description edits on a reseeded document ([#1877](https://github.com/cellajs/cella/issues/1877)) ([57c03dd](https://github.com/cellajs/cella/commit/57c03dd8a7b436ad11b2756fa4bde4a82db7533b))
* the frontend bundle reports its release, and the frontend proxy's Permissions-Policy comes from config ([#1899](https://github.com/cellajs/cella/issues/1899)) ([c23b19f](https://github.com/cellajs/cella/commit/c23b19ff0d92bdd4be6d2fb5cc849f57e7e3a466))
* the service images keep their code read-only to the process, copy only what runs, and drop every Linux capability ([#1879](https://github.com/cellajs/cella/issues/1879)) ([40f9edc](https://github.com/cellajs/cella/commit/40f9edc7beb4d2c632be7dd46666de6565824d6d))


### 🔧 Small improvements

* a batch update refuses one row without failing the rest, and the product batch factories are compositions of exported parts ([#1866](https://github.com/cellajs/cella/issues/1866)) ([024d278](https://github.com/cellajs/cella/commit/024d278e98226fa2900e8ba56ddda30220b0f655))
* a channel is channelId and channelType everywhere, lists sort by orderBy in the URL, avatars take the row ([#1873](https://github.com/cellajs/cella/issues/1873)) ([e568bdb](https://github.com/cellajs/cella/commit/e568bdb28c793c04b6f9a9d3001f8b2dc46d1e8b))
* code moves off the deprecated library APIs it used ([#1870](https://github.com/cellajs/cella/issues/1870)) ([1354f49](https://github.com/cellajs/cella/commit/1354f49fff134959f7292b0cb5eb0b0d0c860ca9))
* the template's docs live in cella/docs/, its security policy in .github/ ([#1876](https://github.com/cellajs/cella/issues/1876)) ([97bc5e7](https://github.com/cellajs/cella/commit/97bc5e7e124108f7c53265764f4a7cb407e6bb6f))


### 🏗️ Build & deps

* the release PR opens as a draft and runs its checks once ready, and two gate jobs become steps of lint ([#1865](https://github.com/cellajs/cella/issues/1865)) ([9a9b220](https://github.com/cellajs/cella/commit/9a9b2204580a65943c5a9ca00e4ff436f5f27204))


### 🧹 Chores

* **deps:** drizzle 1.0.0-rc.6 reads snapshot format 10 and returns dates from raw queries, and the OAuth server boots on oidc-provider 9.15 ([#1897](https://github.com/cellajs/cella/issues/1897)) ([95be35f](https://github.com/cellajs/cella/commit/95be35f2a8e4384066aef6df4703831f6a40ea79))
* doc comments on the share-link exports fit on one line ([#1872](https://github.com/cellajs/cella/issues/1872)) ([58fdaf1](https://github.com/cellajs/cella/commit/58fdaf1ca9f9170b4be073461ab79bd45dc8084f))

## [0.48.0](https://github.com/cellajs/cella/compare/0.47.1...0.48.0) (2026-11-16)


### ⚠ BREAKING CHANGES

* one backup period sets every copy outside the live data, and backend and frontend share one safeRedirectPath ([#1859](https://github.com/cellajs/cella/issues/1859))
* a description opens offline from its cached copy, a schema's example holds only declared fields, and four form and sheet fixes ([#1857](https://github.com/cellajs/cella/issues/1857))
* share links /{code} and /{code}/{letter}{number}, a hotkey fix, one-language typing and fresh raak shots ([#1848](https://github.com/cellajs/cella/issues/1848))
* **auth:** core, flows and account behind one index, a lossless account export, amr claims and admin recovery ([#1847](https://github.com/cellajs/cella/issues/1847))
* one function ends a session, with one row per reason, and a dev reset clears local storage ([#1845](https://github.com/cellajs/cella/issues/1845))
* the template follows CLI 0.8, with an alignment and a codemod for apps ([#1841](https://github.com/cellajs/cella/issues/1841))
* **infra:** production deploys a release only from the default branch ([#1843](https://github.com/cellajs/cella/issues/1843))
* **infra:** the engine serves the current model only, and every stack takes the empty Pulumi passphrase ([#1838](https://github.com/cellajs/cella/issues/1838))

### 🎉 New features

* a description opens offline from its cached copy, a schema's example holds only declared fields, and four form and sheet fixes ([#1857](https://github.com/cellajs/cella/issues/1857)) ([401fd6b](https://github.com/cellajs/cella/commit/401fd6b8993e6be13ad70e7c436c850a61bda59d))
* a manifest names the template paths create-cella changes in a new app ([#1839](https://github.com/cellajs/cella/issues/1839)) ([9e0c840](https://github.com/cellajs/cella/commit/9e0c840faca82b379a96135fb45457173f46eb87))
* **bench:** six sync scenarios on one sync client, and sse-fanout and yjs-typing move onto it ([#1855](https://github.com/cellajs/cella/issues/1855)) ([841293d](https://github.com/cellajs/cella/commit/841293dc77735630c82bf5ecf82be0ed55f493e2))
* **infra:** Env vars & secrets lists a row per feature, the values infra makes rotate from one row, and a .env import is its own action ([#1858](https://github.com/cellajs/cella/issues/1858)) ([d8354f7](https://github.com/cellajs/cella/commit/d8354f78ae6c35e86da85b9e9429467e444a8f7d))
* **infra:** every action that ends by itself waits under one back row ([#1846](https://github.com/cellajs/cella/issues/1846)) ([3757e3b](https://github.com/cellajs/cella/commit/3757e3b5f7a5557b91968ac7810925becc668a64))
* **infra:** production deploys a release only from the default branch ([#1843](https://github.com/cellajs/cella/issues/1843)) ([eb7c67c](https://github.com/cellajs/cella/commit/eb7c67ce78aff6a1c2d6950329569f6182067560))
* **infra:** the TUI follows the sibling CLIs, keeps the menu daily, and offers back, retry or the fix everywhere ([#1844](https://github.com/cellajs/cella/issues/1844)) ([028dfce](https://github.com/cellajs/cella/commit/028dfce0c1513c337fb9aecaae25310361d55419))
* **infra:** Transloadit stores with a write-only key of its own, and the operators hold one policy ([#1849](https://github.com/cellajs/cella/issues/1849)) ([56db180](https://github.com/cellajs/cella/commit/56db18001f8d108a2e02aece4fedbd2b12ede876))
* one backup period sets every copy outside the live data, and backend and frontend share one safeRedirectPath ([#1859](https://github.com/cellajs/cella/issues/1859)) ([d4c5c1f](https://github.com/cellajs/cella/commit/d4c5c1f58a02ae609947dd39ea261c8d6def5036))
* one function ends a session, with one row per reason, and a dev reset clears local storage ([#1845](https://github.com/cellajs/cella/issues/1845)) ([dc465f1](https://github.com/cellajs/cella/commit/dc465f1d7851dd7e1674aa6fef67e1d5d2746045))
* share links /{code} and /{code}/{letter}{number}, a hotkey fix, one-language typing and fresh raak shots ([#1848](https://github.com/cellajs/cella/issues/1848)) ([f9cfa9e](https://github.com/cellajs/cella/commit/f9cfa9e2dc144c6878d131d5b32a21fdcd750fd1))
* **sync:** an audience starts up to three sends before its changes are paced ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** one request updates many attachments ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** queued updates of a scope go out as one batch ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** the person is told when an offline edit was replaced by a newer one ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** the readers of one change share the answer to its range fetch ([#1851](https://github.com/cellajs/cella/issues/1851)) ([c27dee2](https://github.com/cellajs/cella/commit/c27dee24a7699df8adeb6f32ad7edf6b24d02ce8))
* **sync:** under sustained change the API sends one change frame per audience per interval ([cf6a8a2](https://github.com/cellajs/cella/commit/cf6a8a2698cb3e2ee29a4e49bda51b5656348b4f))
* the template follows CLI 0.8, with an alignment and a codemod for apps ([#1841](https://github.com/cellajs/cella/issues/1841)) ([096b59a](https://github.com/cellajs/cella/commit/096b59a7311715535b0d03eaf77476f3228c26d4))


### 🐞 Bug fixes

* **auth:** the passkey user handle takes a length cap, and the system-admin guard test reads past a step-up refusal ([#1854](https://github.com/cellajs/cella/issues/1854)) ([9a5b0ab](https://github.com/cellajs/cella/commit/9a5b0ab9ecb229de9d041d2a9aafe9220b39e9e6))
* **form:** a draft is saved while the person keeps typing ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **organization:** an update that changes nothing writes nothing ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **query:** a queued write and its optimistic rows are stored on the next task, not after the write throttle ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **seen:** pending marks go out when the page hides, in batches the route accepts ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** a follower tab runs a catchup of its own when it connects ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** a list read the budget refused reads again when the wait ends ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** a refused range read waits for its budget and recovers by itself, one read at a time ([cf6a8a2](https://github.com/cellajs/cella/commit/cf6a8a2698cb3e2ee29a4e49bda51b5656348b4f))
* **sync:** a sync cursor is stored after the rows it covers ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** an equal array or object value counts as no change ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** an update that accepts no field writes nothing and answers the stored row ([cf6a8a2](https://github.com/cellajs/cella/commit/cf6a8a2698cb3e2ee29a4e49bda51b5656348b4f))
* the smoke driver follows the email step, which sends the sign-in link at once ([#1840](https://github.com/cellajs/cella/issues/1840)) ([e18496f](https://github.com/cellajs/cella/commit/e18496fd854fe921965e24009081af32ef8359a0))
* two alignments follow CLI 0.8 and an app's tags, and two template checks pass with one language ([#1850](https://github.com/cellajs/cella/issues/1850)) ([d904075](https://github.com/cellajs/cella/commit/d904075529c37b26d794b5f185095b0c3f56f188))


### 🔧 Small improvements

* **auth:** core, flows and account behind one index, a lossless account export, amr claims and admin recovery ([#1847](https://github.com/cellajs/cella/issues/1847)) ([ab7ffed](https://github.com/cellajs/cella/commit/ab7ffed5d106c68fbbaf6388f63314fa7823c11f))
* **cdc:** a change after a quiet window is flushed at once, and at most one flush starts per window ([cf6a8a2](https://github.com/cellajs/cella/commit/cf6a8a2698cb3e2ee29a4e49bda51b5656348b4f))
* **frontend:** an effect hooks sweep that fixes nine effect bugs and drops redundant effects and memos ([#1852](https://github.com/cellajs/cella/issues/1852)) ([b01de7f](https://github.com/cellajs/cella/commit/b01de7f27281629fc741f0bf42ab02f07413960e))
* **infra:** the engine serves the current model only, and every stack takes the empty Pulumi passphrase ([#1838](https://github.com/cellajs/cella/issues/1838)) ([ae2a24e](https://github.com/cellajs/cella/commit/ae2a24e05fd273fa90ef4bab8dc0e65f944698a3))
* **sync:** the numbers server and client both hold live in one shared file ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))
* **sync:** the sync store answers what a scope has read ([d1b3639](https://github.com/cellajs/cella/commit/d1b36398ef139fcf0bd02dd3646052ebab90ce8c))

## [0.47.1](https://github.com/cellajs/cella/compare/0.47.0...0.47.1) (2026-11-14)


### 🐞 Bug fixes

* alignment gaps raak hit upgrading to d5ce329e7 ([#1832](https://github.com/cellajs/cella/issues/1832)) ([bc960c0](https://github.com/cellajs/cella/commit/bc960c01298fb2838046599cbe31b7b4ecea42c1))
* **frontend:** attachments hide views when untracked, and the lobby's menu button reads as a way back ([#1837](https://github.com/cellajs/cella/issues/1837)) ([da30aed](https://github.com/cellajs/cella/commit/da30aed02b809deec2275552dfdd2fab9e5405dc))
* **frontend:** description links open in a new tab, the organizations export reads roles from the cache, and fresh raak shots ([#1835](https://github.com/cellajs/cella/issues/1835)) ([4b222a1](https://github.com/cellajs/cella/commit/4b222a10b10fa8631ccae58060ddc413e30f8050))
* the images copy patches/ for an app whose pnpm patches a dependency, and the organizations export tests follow [#1835](https://github.com/cellajs/cella/issues/1835) ([#1836](https://github.com/cellajs/cella/issues/1836)) ([d100adc](https://github.com/cellajs/cella/commit/d100adce310d2ae702438f003f6b904cc5368daa))


### 📖 Documentation

* docs and marketing copy match the code after a claim-by-claim check ([#1834](https://github.com/cellajs/cella/issues/1834)) ([6b15f76](https://github.com/cellajs/cella/commit/6b15f7670aef189bfd86abd45e12c8ebdb708d29))

## [0.47.0](https://github.com/cellajs/cella/compare/0.46.0...0.47.0) (2026-11-14)


### ⚠ BREAKING CHANGES

* retention runs in the jobs worker, invitations carry a status, one product delete, one signal per cascade, and every lifecycle act named once ([#1829](https://github.com/cellajs/cella/issues/1829))

### 🎉 New features

* an app gets app-utilities.css, the app's page may use the camera and microphone, resting text steps back, and deps ([#1828](https://github.com/cellajs/cella/issues/1828)) ([f2ce332](https://github.com/cellajs/cella/commit/f2ce332ab156d9aef886198af6943c84fdc9bdde))
* an app's own utilities file, camera and microphone on the app's page, softer resting text, and deps ([#1827](https://github.com/cellajs/cella/issues/1827)) ([6e5cf95](https://github.com/cellajs/cella/commit/6e5cf956f0a56f4d43653a24b9e09b1e29de095d))
* an organizations page behind the rail's last button, the home page renders whole, and deps with Node 26.13.1 ([#1820](https://github.com/cellajs/cella/issues/1820)) ([6b9f59a](https://github.com/cellajs/cella/commit/6b9f59a7469e7744e138ce7613860a55dbb97a90))
* retention runs in the jobs worker, invitations carry a status, one product delete, one signal per cascade, and every lifecycle act named once ([#1829](https://github.com/cellajs/cella/issues/1829)) ([eede5b9](https://github.com/cellajs/cella/commit/eede5b93762499b15d10f6b9d880fe04c26b623a))
* system messages go to a Matrix room, with mail as the fallback ([#1830](https://github.com/cellajs/cella/issues/1830)) ([587ddca](https://github.com/cellajs/cella/commit/587ddcaf4b67b125f69aac9dd330d1dd87c45239))
* the skip link shows only past a sidebar, pnpm dev starts Drizzle Studio again, and fresh raak shots ([#1831](https://github.com/cellajs/cella/issues/1831)) ([d5ce329](https://github.com/cellajs/cella/commit/d5ce329e7b934d524dc041bf6f9da6137f54bd76))


### 🐞 Bug fixes

* infra actions pin the app's state bucket, and the stored request reserves its confirmation mail ([#1822](https://github.com/cellajs/cella/issues/1822)) ([80bbad0](https://github.com/cellajs/cella/commit/80bbad09a0c6bdeee70f606f7e11a561e5ae250d))


### 🔧 Small improvements

* **frontend:** a state is styled through one mechanism ([#1826](https://github.com/cellajs/cella/issues/1826)) ([567afde](https://github.com/cellajs/cella/commit/567afde71bb2feb0d2b1db9fe57406e0309a13b8))
* **frontend:** tokens are read by name and declared in a layer ([#1825](https://github.com/cellajs/cella/issues/1825)) ([0346c41](https://github.com/cellajs/cella/commit/0346c415abb815a0d86a0dc886286f19feaf175a))


### 📖 Documentation

* an app's upgrade PR leaves the Size section out ([#1824](https://github.com/cellajs/cella/issues/1824)) ([1c03437](https://github.com/cellajs/cella/commit/1c0343793be8d24a6edc89c35015ec60aed8cebf))

## [0.46.0](https://github.com/cellajs/cella/compare/0.45.0...0.46.0) (2026-11-13)


### ⚠ BREAKING CHANGES

* a board always scrolls inside its own frame, a close X is size-4, an app can declare a share target, and fresh marketing shots ([#1819](https://github.com/cellajs/cella/issues/1819))
* menu rows open their own page, a board that fits at minWidth fills its parent, and more ([#1817](https://github.com/cellajs/cella/issues/1817))
* **frontend:** shared class strings live in utilities, components and primitive variants ([#1816](https://github.com/cellajs/cella/issues/1816))
* **blocknote:** files enter a document through one upload, as blocks that know their file ([#1815](https://github.com/cellajs/cella/issues/1815))
* board fit moves to a corner tab, a sync write retries until answered, and more ([#1813](https://github.com/cellajs/cella/issues/1813))
* eight fixes from the apps' upgrade ledger: page tokens outlive include, ExternalArrow moves to common, and more ([#1812](https://github.com/cellajs/cella/issues/1812))
* **tenants:** tenants carry no subscription columns ([#1807](https://github.com/cellajs/cella/issues/1807))
* **infra:** a scheduled run with nothing to deploy writes no lease, and an operator action deletes the lease's old versions ([#1811](https://github.com/cellajs/cella/issues/1811))

### 🎉 New features

* a board always scrolls inside its own frame, a close X is size-4, an app can declare a share target, and fresh marketing shots ([#1819](https://github.com/cellajs/cella/issues/1819)) ([8c2f6ea](https://github.com/cellajs/cella/commit/8c2f6ea85c0db32536ef85b45bddc441734b4abe))
* **blocknote:** files enter a document through one upload, as blocks that know their file ([#1815](https://github.com/cellajs/cella/issues/1815)) ([4b3c33a](https://github.com/cellajs/cella/commit/4b3c33a16b28e6232707a4f43dc2cfd287a52a61))
* board fit moves to a corner tab, a sync write retries until answered, and more ([#1813](https://github.com/cellajs/cella/issues/1813)) ([6ad032d](https://github.com/cellajs/cella/commit/6ad032dc05199f43d047e1cede472c923db8c9a1))
* contact rows copy their value, the members table can open its invite form, and the docs Links section is Other ([#1818](https://github.com/cellajs/cella/issues/1818)) ([1a365a6](https://github.com/cellajs/cella/commit/1a365a6c089996c7b0fbdd6f2c3678541144e3a8))
* **frontend:** only the open menu row shows its avatar color, and a pointed row group lights up ([#1821](https://github.com/cellajs/cella/issues/1821)) ([e634c1d](https://github.com/cellajs/cella/commit/e634c1d802c4801c9d60f362051f23e1cf9c177e))
* menu rows open their own page, a board that fits at minWidth fills its parent, and more ([#1817](https://github.com/cellajs/cella/issues/1817)) ([d683091](https://github.com/cellajs/cella/commit/d68309107fba7063b3b72899bff3242638b1e558))


### 🐞 Bug fixes

* eight fixes from the apps' upgrade ledger: page tokens outlive include, ExternalArrow moves to common, and more ([#1812](https://github.com/cellajs/cella/issues/1812)) ([8a0e7c7](https://github.com/cellajs/cella/commit/8a0e7c7ca870b9fc49a1630c5447b9bd468c7a07))
* **infra:** a scheduled run with nothing to deploy writes no lease, and an operator action deletes the lease's old versions ([#1811](https://github.com/cellajs/cella/issues/1811)) ([de2a660](https://github.com/cellajs/cella/commit/de2a660debe9846fa3cb66e869ddef5e16f3d6c5))
* **navigation:** unseen badges line up in the menu, and a rail press opens a lobby only from an organization page ([#1809](https://github.com/cellajs/cella/issues/1809)) ([abaca0b](https://github.com/cellajs/cella/commit/abaca0b94dedd46236fed770ab1283c3196207d7))
* **scripts:** the app-shape check starts its test database again ([#1814](https://github.com/cellajs/cella/issues/1814)) ([232704f](https://github.com/cellajs/cella/commit/232704fd09e60d2cc51a7add73b9ce0bc8027734))


### 🔧 Small improvements

* **frontend:** shared class strings live in utilities, components and primitive variants ([#1816](https://github.com/cellajs/cella/issues/1816)) ([a670666](https://github.com/cellajs/cella/commit/a6706663304929c323cdb305f7b70ff487c71def))
* **infra:** the engine image installs production dependencies alone and ships no pnpm store or cache ([#1808](https://github.com/cellajs/cella/issues/1808)) ([f1ba3fc](https://github.com/cellajs/cella/commit/f1ba3fc3d6d8cc5e692c42db90238c55131e244b))
* **tenants:** tenants carry no subscription columns ([#1807](https://github.com/cellajs/cella/issues/1807)) ([e59ddfb](https://github.com/cellajs/cella/commit/e59ddfb03cf70b099c3e72a34757df6be9ccf8fe))

## [0.45.0](https://github.com/cellajs/cella/compare/0.44.0...0.45.0) (2026-11-11)


### ⚠ BREAKING CHANGES

* **infra:** the release PR's apply check is its own job, release-applied, and the apply reruns it once the CI run has ended ([#1803](https://github.com/cellajs/cella/issues/1803))
* **frontend:** one home per kind of motion: transitions for state, presets for motion/react, tw-animate-css gone ([#1805](https://github.com/cellajs/cella/issues/1805))
* the onboarding flow goes, and a new user lands on home ([#1802](https://github.com/cellajs/cella/issues/1802))
* **navigation:** a press on another organization opens its lobby, and menu, search and home rows say more with less ([#1799](https://github.com/cellajs/cella/issues/1799))
* a sign-out always ends: the server decides it first, and no step on the device can hold it up ([#1798](https://github.com/cellajs/cella/issues/1798))
* one name per field across the config, the tables and the API ([#1795](https://github.com/cellajs/cella/issues/1795))
* the link preview image is a shot: a 1200x630 dark JPEG with its size, alt text and twitter:card ([#1796](https://github.com/cellajs/cella/issues/1796))
* **auth:** anonymous sessions: no address served, user-level routes refuse one by default ([#1791](https://github.com/cellajs/cella/issues/1791))
* the footer form stores an info request, and its confirmation promises a reply ([#1792](https://github.com/cellajs/cella/issues/1792))
* company fields an app lacks stay out, a country code is a regionCode everywhere, and the contact form sits beside its map ([#1793](https://github.com/cellajs/cella/issues/1793))

### 🎉 New features

* an accepted invitation opens the channel joined, from the sign-in and from the Accept button ([#1804](https://github.com/cellajs/cella/issues/1804)) ([98fa772](https://github.com/cellajs/cella/commit/98fa772ee954089f61b5149f5f51dd68ca184d4e))
* **auth:** anonymous sessions: no address served, user-level routes refuse one by default ([#1791](https://github.com/cellajs/cella/issues/1791)) ([fcd3d5e](https://github.com/cellajs/cella/commit/fcd3d5e13c24f8cba9229baff1fa3824c22c386a))
* home invitations are alert rows, summed up from four, and the create prompt points at them ([#1800](https://github.com/cellajs/cella/issues/1800)) ([e348512](https://github.com/cellajs/cella/commit/e3485123df6467dcd80edd45547a8f52d8a77410))
* **navigation:** a press on another organization opens its lobby, and menu, search and home rows say more with less ([#1799](https://github.com/cellajs/cella/issues/1799)) ([6f13ea0](https://github.com/cellajs/cella/commit/6f13ea0b2b40ee7299530690f1fd378db65c2838))
* **navigation:** muted unseen badges in the menu, a solid request info field when filled, and dependencies update ([#1806](https://github.com/cellajs/cella/issues/1806)) ([78531f0](https://github.com/cellajs/cella/commit/78531f0271bf4f594aacefd62826f0b1156f58d3))
* the invite form counts a paste and ends on one toast, and a menu row can carry a mark ([#1797](https://github.com/cellajs/cella/issues/1797)) ([44f3e18](https://github.com/cellajs/cella/commit/44f3e18f278e82289c05f7532159e60de28eddc2))
* the link preview image is a shot: a 1200x630 dark JPEG with its size, alt text and twitter:card ([#1796](https://github.com/cellajs/cella/issues/1796)) ([21b7d9b](https://github.com/cellajs/cella/commit/21b7d9b16c01dd2cbbb900b59465e89e8ac4c9e6))


### 🐞 Bug fixes

* a sign-out always ends: the server decides it first, and no step on the device can hold it up ([#1798](https://github.com/cellajs/cella/issues/1798)) ([bd71dee](https://github.com/cellajs/cella/commit/bd71dee0128c7a6a8319ab239707664064749fe3))
* **infra:** the release PR's apply check is its own job, release-applied, and the apply reruns it once the CI run has ended ([#1803](https://github.com/cellajs/cella/issues/1803)) ([05bfabf](https://github.com/cellajs/cella/commit/05bfabf11f82bb9ab32c9abf3277a70d66f912a2))
* **infra:** the TUI says what happens once, in fewer words ([#1790](https://github.com/cellajs/cella/issues/1790)) ([e8405e9](https://github.com/cellajs/cella/commit/e8405e9b4939d2ade05f300f93b9c2ee4c1b1558))
* the footer form stores an info request, and its confirmation promises a reply ([#1792](https://github.com/cellajs/cella/issues/1792)) ([12b325d](https://github.com/cellajs/cella/commit/12b325d160c19d7bc889e6bf530d6ddf79bd3a62))


### 🔧 Small improvements

* company fields an app lacks stay out, a country code is a regionCode everywhere, and the contact form sits beside its map ([#1793](https://github.com/cellajs/cella/issues/1793)) ([a4cebc5](https://github.com/cellajs/cella/commit/a4cebc59cf2c06670bfb794b2ccfb7782f18fe51))
* **frontend:** one home per kind of motion: transitions for state, presets for motion/react, tw-animate-css gone ([#1805](https://github.com/cellajs/cella/issues/1805)) ([0631f48](https://github.com/cellajs/cella/commit/0631f48441bde94de370ee9bd32a5530376f5932))
* one name per field across the config, the tables and the API ([#1795](https://github.com/cellajs/cella/issues/1795)) ([93e53d6](https://github.com/cellajs/cella/commit/93e53d63c4b5ab99150dfa4d611a4bf8c5ef9e4e))
* the onboarding flow goes, and a new user lands on home ([#1802](https://github.com/cellajs/cella/issues/1802)) ([9d892bc](https://github.com/cellajs/cella/commit/9d892bc416f7bedb34d3362ce6af64fe39b99f50))


### 🧪 Tests

* the overlay providers test's router names the path a navigation goes to ([#1801](https://github.com/cellajs/cella/issues/1801)) ([dc6606e](https://github.com/cellajs/cella/commit/dc6606e5db4389ac53b8f9fe78706c12eb0ce2be))

## [0.44.0](https://github.com/cellajs/cella/compare/0.43.0...0.44.0) (2026-11-10)


### ⚠ BREAKING CHANGES

* **frontend:** the app layout gates sign-in, route files keep to glue, and the router renders errors and pending loads ([#1789](https://github.com/cellajs/cella/issues/1789))
* about counters roll their digits, and a lost demo session forgets the demo ([#1788](https://github.com/cellajs/cella/issues/1788))
* surfaces order and hide placements by id, and the startup check goes ([#1784](https://github.com/cellajs/cella/issues/1784))
* **frontend:** dates read in the active language, and Uppy and a second OTel line leave the boot path ([#1785](https://github.com/cellajs/cella/issues/1785))

### 🎉 New features

* about counters roll their digits, and a lost demo session forgets the demo ([#1788](https://github.com/cellajs/cella/issues/1788)) ([d91d122](https://github.com/cellajs/cella/commit/d91d122c83a7df4299a1118a560f4c8ea00d42b3))


### 🐞 Bug fixes

* **frontend:** dates read in the active language, and Uppy and a second OTel line leave the boot path ([#1785](https://github.com/cellajs/cella/issues/1785)) ([db0571e](https://github.com/cellajs/cella/commit/db0571eacf22d9e155d41e4014dae79c43463e93))


### 🔧 Small improvements

* **frontend:** drop defaults that repeat what the receiver already sets ([#1787](https://github.com/cellajs/cella/issues/1787)) ([aa41630](https://github.com/cellajs/cella/commit/aa416300e9ae4a986a4ac82f0b70941423db9d75))
* **frontend:** the app layout gates sign-in, route files keep to glue, and the router renders errors and pending loads ([#1789](https://github.com/cellajs/cella/issues/1789)) ([f0d49c0](https://github.com/cellajs/cella/commit/f0d49c0871a1a3d38a3d5ca6ae9d98250f962ae4))
* surfaces order and hide placements by id, and the startup check goes ([#1784](https://github.com/cellajs/cella/issues/1784)) ([d40a0de](https://github.com/cellajs/cella/commit/d40a0deaf35e9e6e78ac16aaa0ecc10e0033321f))

## [0.43.0](https://github.com/cellajs/cella/compare/0.42.0...0.43.0) (2026-11-09)


### ⚠ BREAKING CHANGES

* **infra:** a guided TUI: home screen, deploy follow, env table, setup to a URL, releases and roll back ([#1768](https://github.com/cellajs/cella/issues/1768))
* a demo keeps to its tenant and its session, and table dates read by day ([#1782](https://github.com/cellajs/cella/issues/1782))

### 🎉 New features

* a demo keeps to its tenant and its session, and table dates read by day ([#1782](https://github.com/cellajs/cella/issues/1782)) ([25dbea7](https://github.com/cellajs/cella/commit/25dbea79e6a8ddfb76cadcb7838734dac4ddfa89))
* **infra:** a guided TUI: home screen, deploy follow, env table, setup to a URL, releases and roll back ([#1768](https://github.com/cellajs/cella/issues/1768)) ([7d94d8a](https://github.com/cellajs/cella/commit/7d94d8a4033693a47a2ab604820eab9ff04a01ac))


### 🐞 Bug fixes

* **frontend:** focus and loading on glass, and glass actions on the auth gradient ([#1781](https://github.com/cellajs/cella/issues/1781)) ([448753e](https://github.com/cellajs/cella/commit/448753e287f4b156d7040c6a62e80c48c8d51af2))
* the apex answers the worker script, and a worker on another host than frontendUrl leaves it ([#1780](https://github.com/cellajs/cella/issues/1780)) ([8f40224](https://github.com/cellajs/cella/commit/8f4022489ce7f574505f26f213c8521a0ebbc0c6))

## [0.42.0](https://github.com/cellajs/cella/compare/0.41.0...0.42.0) (2026-11-09)


### ⚠ BREAKING CHANGES

* the stream moves to /me/stream, auth actions go flat, members name people ([#1773](https://github.com/cellajs/cella/issues/1773))

### 🎉 New features

* a testbed starts with pnpm testbed, beside pnpm dev ([#1771](https://github.com/cellajs/cella/issues/1771)) ([39f25ad](https://github.com/cellajs/cella/commit/39f25ad77533a74ea2681485f00354be98592466))
* **auth:** one email step mails an unrecognized browser a link that signs in or signs up ([#1779](https://github.com/cellajs/cella/issues/1779)) ([c59ef03](https://github.com/cellajs/cella/commit/c59ef030e266717a8edf9684767ba480c18f2c09))
* **blocknote:** pasting or dropping a file uploads it as an attachment ([#1776](https://github.com/cellajs/cella/issues/1776)) ([1e42e47](https://github.com/cellajs/cella/commit/1e42e47b0dd14c36336064ba7a117219469bb0ff))
* **sync:** a migration of any size bypasses the stream, and a new generation refetches through the tiers ([#1774](https://github.com/cellajs/cella/issues/1774)) ([55c1011](https://github.com/cellajs/cella/commit/55c1011b2695a9b5289668e26eb8d0344a2a0c05))
* the about hero says built and hosted in Europe, and the marketing shots are re-shot ([#1777](https://github.com/cellajs/cella/issues/1777)) ([9d56e1a](https://github.com/cellajs/cella/commit/9d56e1aac2105cb05a16638bb96a759416e9c0a0))


### 🐞 Bug fixes

* update forms send only the fields a person changed ([#1775](https://github.com/cellajs/cella/issues/1775)) ([d4fd39c](https://github.com/cellajs/cella/commit/d4fd39ccbcf3789030aa4d11aaff96982c68a536))


### 🔧 Small improvements

* the stream moves to /me/stream, auth actions go flat, members name people ([#1773](https://github.com/cellajs/cella/issues/1773)) ([bc7762c](https://github.com/cellajs/cella/commit/bc7762c54b6a0a143d7995a6731cf7c748dba32e))


### 🧪 Tests

* the magic link budget test opens the account's own link ([#1770](https://github.com/cellajs/cella/issues/1770)) ([1e70ccb](https://github.com/cellajs/cella/commit/1e70ccbe30cd718da1190b6221754544cc94e331))
* the unsubscribe test posts resubscribe at its custom method path ([#1778](https://github.com/cellajs/cella/issues/1778)) ([8e8499e](https://github.com/cellajs/cella/commit/8e8499e9ea1484c64df6cfe3928f58b299762b1d))

## [0.41.0](https://github.com/cellajs/cella/compare/0.40.0...0.41.0) (2026-11-09)


### ⚠ BREAKING CHANGES

* a product's public flag follows its home channel ([#1767](https://github.com/cellajs/cella/issues/1767))
* phone dialogs rise and fade on the drawer's curve, and a table search grows out of its field ([#1766](https://github.com/cellajs/cella/issues/1766))
* a channel can be archived, and a member hides a channel ([#1765](https://github.com/cellajs/cella/issues/1765))
* dependency updates, with the code following i18next 27 and web-push 4 ([#1761](https://github.com/cellajs/cella/issues/1761))
* one validated env module per process, one env file at the repo root ([#1760](https://github.com/cellajs/cella/issues/1760))
* the frontend loses 2,650 lines without losing a feature: line-count levers, single-use folds, inline small Props, and a readability pass ([#1752](https://github.com/cellajs/cella/issues/1752))
* the release PR waits for the apply its release owes ([#1749](https://github.com/cellajs/cella/issues/1749))
* sessions, tokens, notifications, requests, the OAuth flow and the passkey challenge name their classifier kind ([#1748](https://github.com/cellajs/cella/issues/1748))
* a tenant has a kind and an expiry, and a visitor takes a demo ([#1745](https://github.com/cellajs/cella/issues/1745))

### 🎉 New features

* a channel can be archived, and a member hides a channel ([#1765](https://github.com/cellajs/cella/issues/1765)) ([02a7a28](https://github.com/cellajs/cella/commit/02a7a28afcf3ed36a7fd05a05b0a2137d47b0339))
* a nested tenant request joins the open transaction, and a held demo follows the account's membership ([#1758](https://github.com/cellajs/cella/issues/1758)) ([a56f9ae](https://github.com/cellajs/cella/commit/a56f9aee7fdbc1ce05507cb0131bdd7467713e2c))
* a product's public flag follows its home channel ([#1767](https://github.com/cellajs/cella/issues/1767)) ([98a46c5](https://github.com/cellajs/cella/commit/98a46c5bb856ccefcfb543cd765505b43cf1ed44))
* a tenant has a kind and an expiry, and a visitor takes a demo ([#1745](https://github.com/cellajs/cella/issues/1745)) ([d7f28d9](https://github.com/cellajs/cella/commit/d7f28d92006d2e9b246fa71b84ea8dfae9f04181))
* phone dialogs rise and fade on the drawer's curve, and a table search grows out of its field ([#1766](https://github.com/cellajs/cella/issues/1766)) ([7f5714a](https://github.com/cellajs/cella/commit/7f5714ab16cde3726e91434ba7ec61ec9a7aab86))
* reads report what is left of their budget and the warm-up keeps a share for the user, agents sign in as their own seeded user, and menu sub-rows center their names ([#1750](https://github.com/cellajs/cella/issues/1750)) ([e91b330](https://github.com/cellajs/cella/commit/e91b33071126eca61dffbf5e98e33e4ae052c400))
* the release PR waits for the apply its release owes ([#1749](https://github.com/cellajs/cella/issues/1749)) ([ddb4958](https://github.com/cellajs/cella/commit/ddb495819f3d4818a7dbf9e972bfad07e999001d))


### 🐞 Bug fixes

* a lost session on the home page signs in without a redirect ([#1769](https://github.com/cellajs/cella/issues/1769)) ([c26a7cb](https://github.com/cellajs/cella/commit/c26a7cb06898d4424cd71b398e28e6342115c3c4))
* an empty list filter leaves a table unfiltered, and mail waits fit a loaded runner ([#1759](https://github.com/cellajs/cella/issues/1759)) ([ab90104](https://github.com/cellajs/cella/commit/ab90104fc8af8dc971177c7afc045f3c2d5cceb5))
* the persisted cache stores a query or a queued write whose meta holds a toast rule, and the persister tests save through the provider's path ([#1746](https://github.com/cellajs/cella/issues/1746)) ([4a8bd7c](https://github.com/cellajs/cella/commit/4a8bd7cda7f68860f0d6846abb1e39c06237858d))


### 🔧 Small improvements

* **backend:** line-count experiment with a readability pass, 4.1% off backend/src ([#1751](https://github.com/cellajs/cella/issues/1751)) ([c067c2f](https://github.com/cellajs/cella/commit/c067c2f2c5ed932cd70145666a967d0e9b757994))
* one validated env module per process, one env file at the repo root ([#1760](https://github.com/cellajs/cella/issues/1760)) ([fb6d4ba](https://github.com/cellajs/cella/commit/fb6d4ba2f06b197ab4d4cfd4cc7b22b48ce3799e))
* sessions, tokens, notifications, requests, the OAuth flow and the passkey challenge name their classifier kind ([#1748](https://github.com/cellajs/cella/issues/1748)) ([90790cc](https://github.com/cellajs/cella/commit/90790ccd4caf89abd2d8130271a517e8eaa0ec3d))
* **shared:** readability-first line pass over shared/src, 41 lines fewer ([#1757](https://github.com/cellajs/cella/issues/1757)) ([01ba539](https://github.com/cellajs/cella/commit/01ba539d2a16764959629c3ba3d3b6ff497db0ae))
* the frontend loses 2,650 lines without losing a feature: line-count levers, single-use folds, inline small Props, and a readability pass ([#1752](https://github.com/cellajs/cella/issues/1752)) ([3a053cb](https://github.com/cellajs/cella/commit/3a053cbcaedd1583067540d4682fdb0f95d9ff13))


### 📖 Documentation

* leaner docs for newcomers: shorter sentences, prerequisites named once, dense lists ([#1764](https://github.com/cellajs/cella/issues/1764)) ([475e3df](https://github.com/cellajs/cella/commit/475e3df34527df7447dc48d546d58d2f810dcedd))


### 🧹 Chores

* @cellajs/cli 0.7, with the skills and alignments following shoot and adopt ([#1763](https://github.com/cellajs/cella/issues/1763)) ([f1fe67f](https://github.com/cellajs/cella/commit/f1fe67ffc6910431976bf08a8e58a2df8319fafb))
* dependency updates, with the code following i18next 27 and web-push 4 ([#1761](https://github.com/cellajs/cella/issues/1761)) ([9d90a19](https://github.com/cellajs/cella/commit/9d90a19d161e92e8c2a9bcf757dd217bbed26c34))


### 🧪 Tests

* a new app passes the secrets check and the smoke ignores aborted requests ([#1762](https://github.com/cellajs/cella/issues/1762)) ([6caf944](https://github.com/cellajs/cella/commit/6caf94452a909f310bdfa056109f94a78ec1ad69))

## [0.40.0](https://github.com/cellajs/cella/compare/0.39.0...0.40.0) (2026-11-07)


### ⚠ BREAKING CHANGES

* the protocol routes follow their standards: a step-up cookie, held mail links, a bearer challenge on every machine 401, MCP version negotiation, push topics and one-click unsubscribe ([#1742](https://github.com/cellajs/cella/issues/1742))
* users and organizations name their fields as AEP does: givenName, familyName, languageCode, regionCode and timeZone ([#1741](https://github.com/cellajs/cella/issues/1741))
* the REST API follows aep.dev: resource paths, custom methods, problem+json errors, token paging and ETags ([#1736](https://github.com/cellajs/cella/issues/1736))

### 🎉 New features

* the REST API follows aep.dev: resource paths, custom methods, problem+json errors, token paging and ETags ([#1736](https://github.com/cellajs/cella/issues/1736)) ([d5a0645](https://github.com/cellajs/cella/commit/d5a0645b68c86f3ba8bf70c8b74c8b334d34d7bc))
* the selection bar reports what an action did with a way back, an alert can be a component, the scroll spy keeps the router's state, and the app may frame its own pages ([#1743](https://github.com/cellajs/cella/issues/1743)) ([d394ca3](https://github.com/cellajs/cella/commit/d394ca3d3555851b1784643e7198ce7ff52b3744))


### 🐞 Bug fixes

* the image viewer cancels the page wheel from its own viewport, so a cursor resting on it can no longer block page scroll ([#1744](https://github.com/cellajs/cella/issues/1744)) ([cf8d0c5](https://github.com/cellajs/cella/commit/cf8d0c598315035092bed1a53903f0c4833eed2f))
* the protocol routes follow their standards: a step-up cookie, held mail links, a bearer challenge on every machine 401, MCP version negotiation, push topics and one-click unsubscribe ([#1742](https://github.com/cellajs/cella/issues/1742)) ([e6a3dcf](https://github.com/cellajs/cella/commit/e6a3dcf7eeed241293c39bbc5fcc8cc0f5a62c26))


### 🔧 Small improvements

* users and organizations name their fields as AEP does: givenName, familyName, languageCode, regionCode and timeZone ([#1741](https://github.com/cellajs/cella/issues/1741)) ([a717c43](https://github.com/cellajs/cella/commit/a717c432c855cd4ee07f719b6d2bf3bc514e8a47))

## [0.39.0](https://github.com/cellajs/cella/compare/0.38.0...0.39.0) (2026-11-06)


### ⚠ BREAKING CHANGES

* translations move to shared/locales and data files to shared/json, the showcase beside its seed ([#1737](https://github.com/cellajs/cella/issues/1737))

### 🔧 Small improvements

* translations move to shared/locales and data files to shared/json, the showcase beside its seed ([#1737](https://github.com/cellajs/cella/issues/1737)) ([1e07e4a](https://github.com/cellajs/cella/commit/1e07e4a75a338443209f7f9393d902f7a8c7b6ae))


### 🧹 Chores

* the template asks for cli 0.6.6, which keeps an app's copy of a protected file upstream moves ([#1739](https://github.com/cellajs/cella/issues/1739)) ([afddcfd](https://github.com/cellajs/cella/commit/afddcfd144f073c3a829e9cdcb4203dab55b9df2))

## [0.38.0](https://github.com/cellajs/cella/compare/0.37.0...0.38.0) (2026-11-06)


### ⚠ BREAKING CHANGES

* invitations are accepted after an OAuth sign-up and on another device, a used invite link opens the app, and placeholder colors get a dark fill ([#1729](https://github.com/cellajs/cella/issues/1729))
* changed fields ride the mutation bus, not the stored stx ([#1728](https://github.com/cellajs/cella/issues/1728))
* schema docs bucketed by role, names only for shared shapes ([#1726](https://github.com/cellajs/cella/issues/1726))
* the dev tools move into @cellajs/cli: testbed, bench, a11y, screenshots, i18n, style and pentest ([#1723](https://github.com/cellajs/cella/issues/1723))
* invitation answers move under /me, a phone stack on the /about hero, pinch zoom in the attachment viewer, and requests without a response take the app offline ([#1724](https://github.com/cellajs/cella/issues/1724))

### 🎉 New features

* invitation answers move under /me, a phone stack on the /about hero, pinch zoom in the attachment viewer, and requests without a response take the app offline ([#1724](https://github.com/cellajs/cella/issues/1724)) ([48a25e5](https://github.com/cellajs/cella/commit/48a25e5bcd506c297c1e4f3165ce8eef5cd76413))
* invitations are accepted after an OAuth sign-up and on another device, a used invite link opens the app, and placeholder colors get a dark fill ([#1729](https://github.com/cellajs/cella/issues/1729)) ([e1c59c3](https://github.com/cellajs/cella/commit/e1c59c3a2181572bf7890c787af9c59403454ae7))
* marketing screenshots seed from a curated json/showcase.json ([#1727](https://github.com/cellajs/cella/issues/1727)) ([7f099fc](https://github.com/cellajs/cella/commit/7f099fc429b4f347012ead7ae4f243018112f8e0))
* the dev tools move into @cellajs/cli: testbed, bench, a11y, screenshots, i18n, style and pentest ([#1723](https://github.com/cellajs/cella/issues/1723)) ([8c5dd4f](https://github.com/cellajs/cella/commit/8c5dd4f635947b55122a2d120eb80a727373490f))


### 🐞 Bug fixes

* every docs viewer folds schema descriptions behind a help toggle, the account sheet opens from the left on phones, and the attachment stories drive pointer events ([#1734](https://github.com/cellajs/cella/issues/1734)) ([3e36b61](https://github.com/cellajs/cella/commit/3e36b6178e6720ce9db9f0decb56be2eba83b055))
* placeholder avatars keep their light fill in dark mode, covers and banners dim under an overlay ([#1730](https://github.com/cellajs/cella/issues/1730)) ([34ad5f5](https://github.com/cellajs/cella/commit/34ad5f5f7e890844143659e7bd35f2a296f3cd16))


### 🔧 Small improvements

* changed fields ride the mutation bus, not the stored stx ([#1728](https://github.com/cellajs/cella/issues/1728)) ([19793b1](https://github.com/cellajs/cella/commit/19793b1e8cbd783631246d722ad82aa40241cc85))
* schema docs bucketed by role, names only for shared shapes ([#1726](https://github.com/cellajs/cella/issues/1726)) ([2c82e93](https://github.com/cellajs/cella/commit/2c82e93cbb07b501c86999cbc9a7a632538b5d77))


### 🧹 Chores

* the locale types file leaves git, written on install and before the typecheck ([#1731](https://github.com/cellajs/cella/issues/1731)) ([e380611](https://github.com/cellajs/cella/commit/e3806114e76e34664310a26adba3b974e32ff516))


### 🧪 Tests

* the page scroll story starts from a leave, so a cursor resting on the viewer cannot block its first wheel ([#1735](https://github.com/cellajs/cella/issues/1735)) ([d73f25a](https://github.com/cellajs/cella/commit/d73f25a816f64ba9ca12244c08f1a7bbb3b6d044))

## [0.37.0](https://github.com/cellajs/cella/compare/0.36.0...0.37.0) (2026-11-06)


### ⚠ BREAKING CHANGES

* newcomer journey wave two: accept on the link path, admin-only MFA banner, unseen from the join ([#1722](https://github.com/cellajs/cella/issues/1722))
* **infra:** the main job's schedule replaces the runner ([#1718](https://github.com/cellajs/cella/issues/1718))
* notifications show their organization, held invitations mail in its language, and editor, board and menu tuning ([#1715](https://github.com/cellajs/cella/issues/1715))

### 🎉 New features

* about page laptop runs past the window, passkey tiles take a fingerprint badge ([#1719](https://github.com/cellajs/cella/issues/1719)) ([da14065](https://github.com/cellajs/cella/commit/da1406530ae7753568137db6bfe88dbd782f85e5))
* **infra:** the main job's schedule replaces the runner ([#1718](https://github.com/cellajs/cella/issues/1718)) ([dc20b31](https://github.com/cellajs/cella/commit/dc20b31a0ac6ec509e09fda924259c692db565e8))
* newcomer journey wave two: accept on the link path, admin-only MFA banner, unseen from the join ([#1722](https://github.com/cellajs/cella/issues/1722)) ([31b2085](https://github.com/cellajs/cella/commit/31b2085893296779f9c3e9451919d3b549cd021f))
* notifications show their organization, held invitations mail in its language, and editor, board and menu tuning ([#1715](https://github.com/cellajs/cella/issues/1715)) ([4466cb0](https://github.com/cellajs/cella/commit/4466cb08d4038d5012758ca723932970a7b245a9))
* sign-in alternatives group on glass, the React Compiler runs through oxc, and marketing shots are re-shot ([#1721](https://github.com/cellajs/cella/issues/1721)) ([bcee692](https://github.com/cellajs/cella/commit/bcee6920b96933b6cf982bd2354db4c6853fd047))


### 🐞 Bug fixes

* **infra:** the runner reads the registry, which a start of the engine image takes ([#1713](https://github.com/cellajs/cella/issues/1713)) ([8b5748c](https://github.com/cellajs/cella/commit/8b5748ccaa3c8ef5f0528112a2ba2cb617a4d81d))
* newcomer journey findings from raak ([#1720](https://github.com/cellajs/cella/issues/1720)) ([6c738f7](https://github.com/cellajs/cella/commit/6c738f7ba7edd1e4a6f4991424d1ffc8dc86ecaa))


### 🏗️ Build & deps

* one install action, storybook in the test matrix, a fresh-SDK check, and privileged-changes in the merge gate ([#1712](https://github.com/cellajs/cella/issues/1712)) ([865446e](https://github.com/cellajs/cella/commit/865446e20853c6762f63a4c152380aebf872ecab))
* the frontend-build job runs the builder's script; status probes enabled services only ([#1717](https://github.com/cellajs/cella/issues/1717)) ([5ced2d1](https://github.com/cellajs/cella/commit/5ced2d131beea0766cd9956b690b80c6e978eee5))


### 🧹 Chores

* **infra:** the production stack file loses the legacy-servers key ([#1716](https://github.com/cellajs/cella/issues/1716)) ([b250e35](https://github.com/cellajs/cella/commit/b250e35562a152212041b49232b0ec694e6b7fca))

## [0.36.0](https://github.com/cellajs/cella/compare/0.35.0...0.36.0) (2026-11-04)


### ⚠ BREAKING CHANGES

* refactor work ([#1710](https://github.com/cellajs/cella/issues/1710))
* every read is paced, limiters key on the actor and document their budget ([#1708](https://github.com/cellajs/cella/issues/1708))
* TypeScript review: unions over strings, shapes declared once, casts and guards the types now refuse ([#1706](https://github.com/cellajs/cella/issues/1706))

### 🎉 New features

* every read is paced, limiters key on the actor and document their budget ([#1708](https://github.com/cellajs/cella/issues/1708)) ([8e391e6](https://github.com/cellajs/cella/commit/8e391e6d4fc0e3cfec3035b343347ea4e9e077aa))


### 🐞 Bug fixes

* **infra:** the apply prunes a secret the move deleted before the up ([#1703](https://github.com/cellajs/cella/issues/1703)) ([761b49d](https://github.com/cellajs/cella/commit/761b49d329ae1d3afd49b4af3b2cfc6c4b73998b))
* **infra:** the builder's spec generation passes a placeholder database URL ([#1705](https://github.com/cellajs/cella/issues/1705)) ([a865306](https://github.com/cellajs/cella/commit/a865306df7e97ce62f61c3e1df225578314ea345))
* **infra:** the cron home's privilege may read custom, a verified difference still starts the target ([#1707](https://github.com/cellajs/cella/issues/1707)) ([0690b90](https://github.com/cellajs/cella/commit/0690b9059c623d62b988e75c4e9ad2cc622b6c60))
* **infra:** the deploy key writes IPAM, which a private NIC at a reserved address takes ([#1709](https://github.com/cellajs/cella/issues/1709)) ([b975869](https://github.com/cellajs/cella/commit/b975869713f5b758c49a4cd3429886061d41f99d))
* **tests:** route and MCP tests follow the read limiter and the route key order ([#1711](https://github.com/cellajs/cella/issues/1711)) ([5996e03](https://github.com/cellajs/cella/commit/5996e03df24a9eb8f3f07ab7ec95085e3ea20a76))


### 🔧 Small improvements

* refactor work ([#1710](https://github.com/cellajs/cella/issues/1710)) ([f93cd9b](https://github.com/cellajs/cella/commit/f93cd9b17320dbf4cb5f31f73b38c66c917b207f))
* TypeScript review: unions over strings, shapes declared once, casts and guards the types now refuse ([#1706](https://github.com/cellajs/cella/issues/1706)) ([4eef5e5](https://github.com/cellajs/cella/commit/4eef5e5530d7022f409b925a2b7d2ef20d9e3873))

## [0.35.0](https://github.com/cellajs/cella/compare/0.34.0...0.35.0) (2026-11-04)


### ⚠ BREAKING CHANGES

* every table bar searches with chips, a list's sort default lives in its schema, one hover fill ([#1701](https://github.com/cellajs/cella/issues/1701))
* fields every writer sets are required ([#1700](https://github.com/cellajs/cella/issues/1700))
* a list's main action floats on a phone, phone dialogs fill the screen ([#1699](https://github.com/cellajs/cella/issues/1699))
* **infra:** one-day keys, no key on a machine, machines out of Pulumi, traffic by health, the applied engine, teardown in one act ([#1691](https://github.com/cellajs/cella/issues/1691))
* mechanism review: one pattern per failure, one engine, one path per job ([#1696](https://github.com/cellajs/cella/issues/1696))
* tooling review verdicts, groups 1 to 6 ([#1695](https://github.com/cellajs/cella/issues/1695))
* apps print their own ASCII art from appConfig.asciiArt ([#1688](https://github.com/cellajs/cella/issues/1688))
* drop impersonation ([#1685](https://github.com/cellajs/cella/issues/1685))
* one origin per mode, service ports on config, menu rows drag across Archived, resizable panels that fit ([#1684](https://github.com/cellajs/cella/issues/1684))
* durable refetch marks, replays that survive a lost session and a deploy, list reads merged with the changes they overlap ([#1683](https://github.com/cellajs/cella/issues/1683))

### 🎉 New features

* a list's main action floats on a phone, phone dialogs fill the screen ([#1699](https://github.com/cellajs/cella/issues/1699)) ([e11bec3](https://github.com/cellajs/cella/commit/e11bec359cd12ec21de1498393fb044c82630e85))
* apps print their own ASCII art from appConfig.asciiArt ([#1688](https://github.com/cellajs/cella/issues/1688)) ([afbd918](https://github.com/cellajs/cella/commit/afbd918b606892964a431049c52804446457ddb9))
* **docs:** a schema description reads as a prose line under its field ([#1692](https://github.com/cellajs/cella/issues/1692)) ([d11e53a](https://github.com/cellajs/cella/commit/d11e53a7eeceb1ee3f099670f764be9c52099641))
* **docs:** one Errors row with short labels, schema names that open a sheet ([#1690](https://github.com/cellajs/cella/issues/1690)) ([09f3606](https://github.com/cellajs/cella/commit/09f3606bfdf2f39ad43511c8a3884cf6b33377ea))
* drop impersonation ([#1685](https://github.com/cellajs/cella/issues/1685)) ([de26a31](https://github.com/cellajs/cella/commit/de26a3147dac001b97a4614f3df697b2816dcee5))
* every table bar searches with chips, a list's sort default lives in its schema, one hover fill ([#1701](https://github.com/cellajs/cella/issues/1701)) ([3403cfe](https://github.com/cellajs/cella/commit/3403cfe06f99db8d9836211212e1204f300314e3))
* fields every writer sets are required ([#1700](https://github.com/cellajs/cella/issues/1700)) ([8b21735](https://github.com/cellajs/cella/commit/8b217355c46fc290e81e20b8c073d54f64b54232))
* **infra:** one-day keys, no key on a machine, machines out of Pulumi, traffic by health, the applied engine, teardown in one act ([#1691](https://github.com/cellajs/cella/issues/1691)) ([ea86a5e](https://github.com/cellajs/cella/commit/ea86a5edf2fc9e7a50c1e00d38a6ba0fa3595c28))
* one origin per mode, service ports on config, menu rows drag across Archived, resizable panels that fit ([#1684](https://github.com/cellajs/cella/issues/1684)) ([a83ad20](https://github.com/cellajs/cella/commit/a83ad2071140ec9397dc0caac6cbaaf67bfa50dd))


### 🐞 Bug fixes

* a new app's first run says where to go, and pnpm test passes on it ([#1681](https://github.com/cellajs/cella/issues/1681)) ([ed4f4d8](https://github.com/cellajs/cella/commit/ed4f4d890810ebbd5bc6c5e16117772ced09a52e))
* app-shape check anchor follows the commentEmail type cleanup ([#1694](https://github.com/cellajs/cella/issues/1694)) ([8c2cd8f](https://github.com/cellajs/cella/commit/8c2cd8f84b4385a22e8d2290890e5ec6ad6bd57c))
* durable refetch marks, replays that survive a lost session and a deploy, list reads merged with the changes they overlap ([#1683](https://github.com/cellajs/cella/issues/1683)) ([11e2dfc](https://github.com/cellajs/cella/commit/11e2dfcc268e62ab668c568021729e07df6ec59e))
* **infra:** rotations redeploy the live release, run records read in order, no metadata for app containers ([#1686](https://github.com/cellajs/cella/issues/1686)) ([62060a1](https://github.com/cellajs/cella/commit/62060a1971c05f538141054b65fffaebfa23b0ea))
* **tests:** every member row in the CSV export test has a membership ([#1702](https://github.com/cellajs/cella/issues/1702)) ([f736832](https://github.com/cellajs/cella/commit/f736832a94165ae2e6200dcf7b58c0d1998644ad))
* **tests:** the deleted-storage test empties the queue first, invite stories wait for a rolled summary ([#1698](https://github.com/cellajs/cella/issues/1698)) ([56dad5c](https://github.com/cellajs/cella/commit/56dad5c2eb3189b99de18433d8ca491c31b79f81))
* ui tuning: board fit handle, touch-only hover, theme stroke width, icon-only search chips ([#1697](https://github.com/cellajs/cella/issues/1697)) ([c605c52](https://github.com/cellajs/cella/commit/c605c525cf6348d7ed4caa4897bac992e5db37b7))
* UI tuning: dev email note, menu edit rows, auth email pill, docs hairline, drawer lead names ([#1689](https://github.com/cellajs/cella/issues/1689)) ([4fbe330](https://github.com/cellajs/cella/commit/4fbe33007d12940d6b1fb2fca5d2e4000f50394b))


### 🔧 Small improvements

* mechanism review: one pattern per failure, one engine, one path per job ([#1696](https://github.com/cellajs/cella/issues/1696)) ([6d53a48](https://github.com/cellajs/cella/commit/6d53a489b40ce0b110115332d0217bc5c2a9d0ec))
* tooling review verdicts, groups 1 to 6 ([#1695](https://github.com/cellajs/cella/issues/1695)) ([87ac567](https://github.com/cellajs/cella/commit/87ac567181ced123a647a13592610e2c9f655fb3))


### 🧹 Chores

* remove one-run tooling, temporary scripts live in the gitignored .scratch folder ([#1693](https://github.com/cellajs/cella/issues/1693)) ([a224036](https://github.com/cellajs/cella/commit/a22403612c81a6452cde331b17aad7d097281c19))

## [0.34.0](https://github.com/cellajs/cella/compare/0.33.0...0.34.0) (2026-11-02)


### ⚠ BREAKING CHANGES

* one dev port number per app, a pinned menu leaves the page in use, docs response headers ([#1680](https://github.com/cellajs/cella/issues/1680))
* **frontend:** search chips open as a dialog on a phone, logo art split, channel tile and UI tuning ([#1679](https://github.com/cellajs/cella/issues/1679))
* **frontend:** invite forms start from big buttons and collect addresses in tiles ([#1678](https://github.com/cellajs/cella/issues/1678))
* **frontend:** invite forms share one state language, and a send says what happened per address ([#1677](https://github.com/cellajs/cella/issues/1677))
* plain search words, and filters as chips in the search field ([#1674](https://github.com/cellajs/cella/issues/1674))
* a new app's seeded admin signs in, modules have no optional flag ([#1672](https://github.com/cellajs/cella/issues/1672))

### 🎉 New features

* **frontend:** invite forms share one state language, and a send says what happened per address ([#1677](https://github.com/cellajs/cella/issues/1677)) ([ba5588f](https://github.com/cellajs/cella/commit/ba5588f6fba3aea4d86de0e72e9577fea4e00601))
* **frontend:** invite forms start from big buttons and collect addresses in tiles ([#1678](https://github.com/cellajs/cella/issues/1678)) ([4a08f98](https://github.com/cellajs/cella/commit/4a08f98981dd346f7ffbf8547567ea7c731abc91))
* **frontend:** search chips open as a dialog on a phone, logo art split, channel tile and UI tuning ([#1679](https://github.com/cellajs/cella/issues/1679)) ([28fe406](https://github.com/cellajs/cella/commit/28fe406d0bd2e191d3b5aa7b4104540cd4c17efe))
* one dev port number per app, a pinned menu leaves the page in use, docs response headers ([#1680](https://github.com/cellajs/cella/issues/1680)) ([f63a22d](https://github.com/cellajs/cella/commit/f63a22dcba9e43fca4c34182e067b7a1910c7819))
* plain search words, and filters as chips in the search field ([#1674](https://github.com/cellajs/cella/issues/1674)) ([210be2d](https://github.com/cellajs/cella/commit/210be2d3cfa9c382399aa35414c56b1a1dca2468))


### 🐞 Bug fixes

* a new app's seeded admin signs in, modules have no optional flag ([#1672](https://github.com/cellajs/cella/issues/1672)) ([e96927f](https://github.com/cellajs/cella/commit/e96927f2ada6ef45ec3388b1bfc911f7a2dd1357))
* **frontend:** Backspace brings a search keyword back whole ([#1676](https://github.com/cellajs/cella/issues/1676)) ([2c1a476](https://github.com/cellajs/cella/commit/2c1a47662985a814dc2774c7bf50af77e5b17765))
* **frontend:** recent searches above compact filters, and saved after a suggestion ([#1675](https://github.com/cellajs/cella/issues/1675)) ([1fe5fab](https://github.com/cellajs/cella/commit/1fe5fab02d878ee6b25c308d60bb9248cb503d12))

## [0.33.0](https://github.com/cellajs/cella/compare/0.32.0...0.33.0) (2026-10-31)


### ⚠ BREAKING CHANGES

* **frontend:** pinned UI steps aside while editing text on a phone, list totals fix, android-emulator skill ([#1671](https://github.com/cellajs/cella/issues/1671))
* **frontend:** data grid has one keyboard model ([#1670](https://github.com/cellajs/cella/issues/1670))
* **frontend:** panel groups collapse through the app, smaller group labels, docs TL;DR block ([#1667](https://github.com/cellajs/cella/issues/1667))

### 🎉 New features

* **frontend:** pinned UI steps aside while editing text on a phone, list totals fix, android-emulator skill ([#1671](https://github.com/cellajs/cella/issues/1671)) ([aa9fed1](https://github.com/cellajs/cella/commit/aa9fed11a96c9550df70a0586d0c61b840947ca3))
* **skills:** css-review, a whole-app review of classes and CSS ([#1669](https://github.com/cellajs/cella/issues/1669)) ([33c278d](https://github.com/cellajs/cella/commit/33c278dc42ecc08acdf18e07cf5c74fd3aca1a0c))


### 🐞 Bug fixes

* **frontend:** panel groups collapse through the app, smaller group labels, docs TL;DR block ([#1667](https://github.com/cellajs/cella/issues/1667)) ([7785e2a](https://github.com/cellajs/cella/commit/7785e2a12f523420446571132ae00a667e966b36))


### 🔧 Small improvements

* **frontend:** data grid has one keyboard model ([#1670](https://github.com/cellajs/cella/issues/1670)) ([0948a37](https://github.com/cellajs/cella/commit/0948a3754767003c96d78d9ed30a5443d7b23563))

## [0.32.0](https://github.com/cellajs/cella/compare/0.31.1...0.32.0) (2026-10-30)


### ⚠ BREAKING CHANGES

* **infra:** commit the project id in the stack file, drop keychain and op pointers ([#1665](https://github.com/cellajs/cella/issues/1665))

### 🎉 New features

* **frontend:** shared code block and theme, docs access popovers ([#1666](https://github.com/cellajs/cella/issues/1666)) ([385ab44](https://github.com/cellajs/cella/commit/385ab44e3b2ef74e72a034de219d1240584e3f5a))
* show each release's deploy in GitHub's Deployments panel ([#1663](https://github.com/cellajs/cella/issues/1663)) ([2016462](https://github.com/cellajs/cella/commit/2016462297ca5ba1f225788ffe65a42dfba9e3a1))


### 🔧 Small improvements

* **infra:** commit the project id in the stack file, drop keychain and op pointers ([#1665](https://github.com/cellajs/cella/issues/1665)) ([f45f3e3](https://github.com/cellajs/cella/commit/f45f3e377aa6f9f4db26432310735e881fc4db7b))

## [0.31.1](https://github.com/cellajs/cella/compare/0.31.0...0.31.1) (2026-10-30)


### 🐞 Bug fixes

* **infra:** keep the boot diagnostics policy within Scaleway's 10 statements ([#1661](https://github.com/cellajs/cella/issues/1661)) ([f496623](https://github.com/cellajs/cella/commit/f4966236dfcdc5fbac937b7301f6d4ddf3b6f81d))

## [0.31.0](https://github.com/cellajs/cella/compare/0.30.0...0.31.0) (2026-10-30)


### ⚠ BREAKING CHANGES

* **frontend:** segmented control, docs operations search and access, chevrons that only toggle ([#1659](https://github.com/cellajs/cella/issues/1659))
* security review fixes, batches 1 to 4 combined ([#1656](https://github.com/cellajs/cella/issues/1656))
* **sso:** a federated address proves only its connection's domains ([#1641](https://github.com/cellajs/cella/issues/1641))
* **auth:** one step-up code, one OAuth state cookie, known-browser cap ([#1642](https://github.com/cellajs/cella/issues/1642))
* **memberships:** no grant outranks the role of whoever grants it ([#1644](https://github.com/cellajs/cella/issues/1644))
* **backend:** caps on tenants per user and push subscriptions ([#1647](https://github.com/cellajs/cella/issues/1647))
* **dev:** dev servers and database ports bind loopback ([#1649](https://github.com/cellajs/cella/issues/1649))
* **attachments:** presigned non-media downloads, tokens need an org ([#1650](https://github.com/cellajs/cella/issues/1650))
* **sync:** bounded clock skew, locked quotas, deletes carry their stx ([#1651](https://github.com/cellajs/cella/issues/1651))
* **mail:** caps on security alerts, invitations per tenant and address ([#1652](https://github.com/cellajs/cella/issues/1652))
* **infra:** one zone for the deploy path ([#1654](https://github.com/cellajs/cella/issues/1654))
* **backend:** caps on bodies, stamps, batches, documents, SSE slots ([#1627](https://github.com/cellajs/cella/issues/1627))

### 🎉 New features

* **frontend:** segmented control, docs operations search and access, chevrons that only toggle ([#1659](https://github.com/cellajs/cella/issues/1659)) ([cb99d23](https://github.com/cellajs/cella/commit/cb99d237e6056615b090d6c999b5fda341b14898))


### 🐞 Bug fixes

* a tab reloads when another user signs in, caches last 10 s ([#1637](https://github.com/cellajs/cella/issues/1637)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **attachments:** presigned non-media downloads, tokens need an org ([#1650](https://github.com/cellajs/cella/issues/1650)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **auth:** accept TOTP one step either side, cap failures per 3 weeks ([#1640](https://github.com/cellajs/cella/issues/1640)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **auth:** an accepted invitation adds no address to the account ([#1634](https://github.com/cellajs/cella/issues/1634)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **auth:** one step-up code, one OAuth state cookie, known-browser cap ([#1642](https://github.com/cellajs/cella/issues/1642)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **auth:** sign-in answers alike whether an account holds the address ([#1648](https://github.com/cellajs/cella/issues/1648)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **auth:** step-up to end another session, sign-out writes first ([#1643](https://github.com/cellajs/cella/issues/1643)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **backend:** caps on bodies, stamps, batches, documents, SSE slots ([#1627](https://github.com/cellajs/cella/issues/1627)) ([99b66bb](https://github.com/cellajs/cella/commit/99b66bbbd0b82c8dbb8e4aab7bb5e29d2d177ca1))
* **backend:** caps on tenants per user and push subscriptions ([#1647](https://github.com/cellajs/cella/issues/1647)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **backend:** every request string takes a length cap ([#1630](https://github.com/cellajs/cella/issues/1630)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **backend:** keep error causes, push endpoints and raw IPs out of logs ([#1633](https://github.com/cellajs/cella/issues/1633)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **backend:** pool error no longer ends the process, health stays cheap ([#1646](https://github.com/cellajs/cella/issues/1646)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **backend:** tunnel mode refuses to boot with the example secrets ([#1631](https://github.com/cellajs/cella/issues/1631)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **dev:** dev servers and database ports bind loopback ([#1649](https://github.com/cellajs/cella/issues/1649)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **frontend:** scroll helpers work under vitest, sidebar story keeps its rows in place ([#1660](https://github.com/cellajs/cella/issues/1660)) ([06f4dea](https://github.com/cellajs/cella/commit/06f4deac30b5c95c6b5dda3b4add5d94a10c5a4f))
* **infra:** apply refuses while the database's public endpoint is open ([#1658](https://github.com/cellajs/cella/issues/1658)) ([cad8a2c](https://github.com/cellajs/cella/commit/cad8a2c576d560d2d54c8e03fb846c471992d03e))
* **infra:** bases pinned by digest, CLI release-age exemption narrowed ([#1645](https://github.com/cellajs/cella/issues/1645)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **mail:** caps on security alerts, invitations per tenant and address ([#1652](https://github.com/cellajs/cella/issues/1652)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **mcp:** the challenge names read scopes, overwriting tools are destructive ([#1638](https://github.com/cellajs/cella/issues/1638)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **memberships:** no grant outranks the role of whoever grants it ([#1644](https://github.com/cellajs/cella/issues/1644)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* security review fixes, batches 1 to 4 combined ([#1656](https://github.com/cellajs/cella/issues/1656)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **sso:** a federated address proves only its connection's domains ([#1641](https://github.com/cellajs/cella/issues/1641)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **sync:** an echo needs the tab's user, edits skip a sent create ([#1653](https://github.com/cellajs/cella/issues/1653)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **sync:** bounded clock skew, locked quotas, deletes carry their stx ([#1651](https://github.com/cellajs/cella/issues/1651)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **sync:** stalled streams end at 64 KiB, connects recheck memberships ([#1636](https://github.com/cellajs/cella/issues/1636)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))
* **yjs:** the relay refuses an awareness entry past its state cap ([#1629](https://github.com/cellajs/cella/issues/1629)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))


### 🔧 Small improvements

* **infra:** one identity plan for the apply and the deploy ([#1655](https://github.com/cellajs/cella/issues/1655)) ([399f884](https://github.com/cellajs/cella/commit/399f884dcf8fd441e86c08dd6b2d1660a4864392))
* **infra:** one zone for the deploy path ([#1654](https://github.com/cellajs/cella/issues/1654)) ([0f8d7ff](https://github.com/cellajs/cella/commit/0f8d7ff868e1bbaf26ad49d05a261c708ec63c49))


### 📖 Documentation

* **infra:** match the infra docs and CLI messages to the code ([#1657](https://github.com/cellajs/cella/issues/1657)) ([9f51fde](https://github.com/cellajs/cella/commit/9f51fde653baaf8d4e1d41f0eb8aedff253e8a61))
* the client address needs exactly one appending proxy ([#1632](https://github.com/cellajs/cella/issues/1632)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))


### 🧪 Tests

* **security:** no request body names a server-only column ([#1639](https://github.com/cellajs/cella/issues/1639)) ([df8a3d2](https://github.com/cellajs/cella/commit/df8a3d22bd3974bd75652afe385727de8fd1ade3))

## [0.30.0](https://github.com/cellajs/cella/compare/0.29.1...0.30.0) (2026-10-29)


### ⚠ BREAKING CHANGES

* **sync:** range reads return soft-deleted rows as tombstones ([#1624](https://github.com/cellajs/cella/issues/1624))
* one search grammar, marks in every list, one search field, phone panel over the tabs ([#1621](https://github.com/cellajs/cella/issues/1621))
* **infra:** secret paths start at the project's root ([#1620](https://github.com/cellajs/cella/issues/1620))
* **frontend:** phone search panel and View menu, confirmations as drawer rows, country and timezone fields ([#1615](https://github.com/cellajs/cella/issues/1615))
* **infra:** the observer key reads nothing that holds a key, and works from any address ([#1612](https://github.com/cellajs/cella/issues/1612))

### 🎉 New features

* **frontend:** phone search panel and View menu, confirmations as drawer rows, country and timezone fields ([#1615](https://github.com/cellajs/cella/issues/1615)) ([189ca17](https://github.com/cellajs/cella/commit/189ca1794104bd68ffc3e494b067a5e483c0948d))
* **infra:** the observer key reads nothing that holds a key, and works from any address ([#1612](https://github.com/cellajs/cella/issues/1612)) ([abb3d8c](https://github.com/cellajs/cella/commit/abb3d8cee40af5b91ce2dc9e6d728d2ce654a2bc))
* one search grammar, marks in every list, one search field, phone panel over the tabs ([#1621](https://github.com/cellajs/cella/issues/1621)) ([5b28037](https://github.com/cellajs/cella/commit/5b28037c4665c63ecb8344b52bf21d11b1406f07))


### 🐞 Bug fixes

* **auth:** retired signing keys age out, API key cache lasts 10 s ([#1623](https://github.com/cellajs/cella/issues/1623)) ([35a9dd7](https://github.com/cellajs/cella/commit/35a9dd72ecbf6f179851bf4743678556f9412ed2))
* grid wrap and tab arrangement cells, email logo tile in the page grey and a one-line footer ([#1619](https://github.com/cellajs/cella/issues/1619)) ([2047b58](https://github.com/cellajs/cella/commit/2047b58174ed329872d39cee9b2a02713882c9d6))
* **infra:** compare a run only with the definition it was started from ([#1626](https://github.com/cellajs/cella/issues/1626)) ([945fe9e](https://github.com/cellajs/cella/commit/945fe9eb1c3cdb575667fd4f7495a44f696b3cf7))
* **infra:** read the main job's startup command on Serverless Jobs v1alpha2 ([#1616](https://github.com/cellajs/cella/issues/1616)) ([ffe41f1](https://github.com/cellajs/cella/commit/ffe41f151a5ad50a98e077220381efdc96205ec4))
* keep the editor and Uppy off a visitor's page load, serve assets as brotli ([#1613](https://github.com/cellajs/cella/issues/1613)) ([d23a447](https://github.com/cellajs/cella/commit/d23a447c0ed73561fc9b4e7d5c47c5a73fe3055e))
* names stay text in Trans and CSV exports, presence colours are hex ([#1625](https://github.com/cellajs/cella/issues/1625)) ([ec35da6](https://github.com/cellajs/cella/commit/ec35da6a3364f01257dacfcf01d3cb2c26d1b097))
* **sync:** range reads return soft-deleted rows as tombstones ([#1624](https://github.com/cellajs/cella/issues/1624)) ([3e35945](https://github.com/cellajs/cella/commit/3e35945cbdc695d9f3ab64f81608252a322f28eb))


### 🔧 Small improvements

* **infra:** secret paths start at the project's root ([#1620](https://github.com/cellajs/cella/issues/1620)) ([b017cc7](https://github.com/cellajs/cella/commit/b017cc704fa93d4022e9f0a5d11f9fd6ca1ac310))


### 🧹 Chores

* **infra:** cella has no staging environment ([#1618](https://github.com/cellajs/cella/issues/1618)) ([ddf0595](https://github.com/cellajs/cella/commit/ddf0595aa696b0277c839767b9f84e66faca6f1a))
* **infra:** cella's staging stops deploying, ahead of its teardown ([#1617](https://github.com/cellajs/cella/issues/1617)) ([726faee](https://github.com/cellajs/cella/commit/726faee5e8e7aacff638a5471bade6bc2699a2db))


### 🧪 Tests

* **security:** pin the SQL assembly and outbound request holds (C3, C5) ([#1622](https://github.com/cellajs/cella/issues/1622)) ([4ddfd5f](https://github.com/cellajs/cella/commit/4ddfd5f3b72181b4b3caab3df08d3af08d8cb8c5))

## [0.29.1](https://github.com/cellajs/cella/compare/0.29.0...0.29.1) (2026-10-29)


### 🎉 New features

* ui tickets, fizzing marketing marks, opaque sticky bars, org switcher row, panel drawers, zod jitless ([#1611](https://github.com/cellajs/cella/issues/1611)) ([264154a](https://github.com/cellajs/cella/commit/264154a32c12e9f489d1ac5bc90796967dc5d803))


### 🐞 Bug fixes

* **infra:** a build reads only its own builder's reports ([#1610](https://github.com/cellajs/cella/issues/1610)) ([48f7da9](https://github.com/cellajs/cella/commit/48f7da93e5e7a0291972272ec16c48b3f0c4b0c4))

## [0.29.0](https://github.com/cellajs/cella/compare/0.28.0...0.29.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* **infra:** staging is opt-in: it deploys only while infra/environments has its line ([#1607](https://github.com/cellajs/cella/issues/1607))
* **infra:** the infra decisions in code: runner reach watched, Rotate keys covers it, Owner keys expire ([#1596](https://github.com/cellajs/cella/issues/1596))

### 🎉 New features

* **infra:** staging is opt-in: it deploys only while infra/environments has its line ([#1607](https://github.com/cellajs/cella/issues/1607)) ([cb69d6a](https://github.com/cellajs/cella/commit/cb69d6a03b52036cdd15b48faf5173192111c598))


### 🐞 Bug fixes

* **infra:** a builder whose type is out of stock is made in the next zone of the region ([#1605](https://github.com/cellajs/cella/issues/1605)) ([16add0d](https://github.com/cellajs/cella/commit/16add0d05820fbd8d0844ad9d5b95f4f5217397b))


### 🔧 Small improvements

* **infra:** the infra decisions in code: runner reach watched, Rotate keys covers it, Owner keys expire ([#1596](https://github.com/cellajs/cella/issues/1596)) ([39bc621](https://github.com/cellajs/cella/commit/39bc621948fef295c6dbbf4637843179a206215f))

## [0.28.0](https://github.com/cellajs/cella/compare/0.27.0...0.28.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* template changes reach an app as an upgrade: pnpm cella upgrade, the cella-upgrade skill, breaking alignments ([#1595](https://github.com/cellajs/cella/issues/1595))

### 🐞 Bug fixes

* **backend:** a deploy whose admin role may not use pg_cron migrates without the retention job and says so ([#1600](https://github.com/cellajs/cella/issues/1600)) ([63f37a1](https://github.com/cellajs/cella/commit/63f37a1f3b71d5f91985a0139f1f23a7842790d6))


### 🔧 Small improvements

* template changes reach an app as an upgrade: pnpm cella upgrade, the cella-upgrade skill, breaking alignments ([#1595](https://github.com/cellajs/cella/issues/1595)) ([6dad463](https://github.com/cellajs/cella/commit/6dad4631fd0d47a6b328cf4cefe9736f76b191a3))


### 📖 Documentation

* every sentence is about its page, and a link stays only where a reader needs it ([#1603](https://github.com/cellajs/cella/issues/1603)) ([4d255ca](https://github.com/cellajs/cella/commit/4d255cae0bd10633181fbaf7f75b70adb3f5d095))


### 🧹 Chores

* **infra:** stack files carry the salts of the rotated passphrases ([#1597](https://github.com/cellajs/cella/issues/1597)) ([8321350](https://github.com/cellajs/cella/commit/83213503cd154a50406bcb85f0947853c57cde26))

## [0.27.0](https://github.com/cellajs/cella/compare/0.26.0...0.27.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* **backend:** routes document the error statuses they answer with, and tests refuse an undocumented one ([#1591](https://github.com/cellajs/cella/issues/1591))

### 🎉 New features

* **backend:** routes document the error statuses they answer with, and tests refuse an undocumented one ([#1591](https://github.com/cellajs/cella/issues/1591)) ([7520e6a](https://github.com/cellajs/cella/commit/7520e6a27cc6588b21a16b775d5f74b5bfea232c))


### 🐞 Bug fixes

* **backend:** the deploy's migrate step reads pg_cron's database from its env on managed Postgres ([#1598](https://github.com/cellajs/cella/issues/1598)) ([7d7b6a3](https://github.com/cellajs/cella/commit/7d7b6a35913eac29525c9bc7d32d6067de283271))
* sessions list reads as sign-ins, not alarms ([#1589](https://github.com/cellajs/cella/issues/1589)) ([8f5dfc6](https://github.com/cellajs/cella/commit/8f5dfc64f2a7b0658f8272cc460d071ca7aafcbd))


### 🔧 Small improvements

* **locales:** one key per sentence, key families made consistent, a lowercase formatter and default variables ([#1590](https://github.com/cellajs/cella/issues/1590)) ([c04fffe](https://github.com/cellajs/cella/commit/c04fffef6897a17f7296c9374b3e13d023967627))


### 🧹 Chores

* ui tuning: offline files button with a fill meter, shorter dialog bar, marks above it, fade-only text ([#1592](https://github.com/cellajs/cella/issues/1592)) ([ab7ae7e](https://github.com/cellajs/cella/commit/ab7ae7eb689c166abc7072b3ddc414807cf1c107))

## [0.26.0](https://github.com/cellajs/cella/compare/0.25.0...0.26.0) (2026-10-28)


### ⚠ BREAKING CHANGES

* consistency sweep leftovers, SSO pointer mail, suspended tenants refuse materialize, quota counts rows ([#1586](https://github.com/cellajs/cella/issues/1586))
* **shared:** consistency sweep group 36, style rules refuse what AGENTS.md refuses, commit bodies cannot skip headers ([#1579](https://github.com/cellajs/cella/issues/1579))
* **stream:** change and signal frames, membership and the inbox as signals ([#1583](https://github.com/cellajs/cella/issues/1583)).
* **auth,oauth-server,guards:** consistency sweep follow-up, cross-group names, MCP and OAuth stop with the API ([#1582](https://github.com/cellajs/cella/issues/1582))
* **emails:** request details, address-proven invitations, one text per job, unsubscribe on POST and dark mode ([#1571](https://github.com/cellajs/cella/issues/1571))
* **middlewares,permissions:** consistency sweep group 29, detail cache keyed by row id, concurrent misses answer ([#1576](https://github.com/cellajs/cella/issues/1576))
* **oauth-server,tenants:** consistency sweep group 27, consent bodies parse, the sweep keeps restored tenants ([#1570](https://github.com/cellajs/cella/issues/1570))
* **frontend:** buttons follow shadcn base-vega, plain and none variants removed ([#1568](https://github.com/cellajs/cella/issues/1568))
* **entities,organization:** consistency sweep group 24, catchup hints reach apps without leaking ids, stream topics ([#1567](https://github.com/cellajs/cella/issues/1567))
* **auth:** step-up mails a code, API keys and consent need a second factor ([#1565](https://github.com/cellajs/cella/issues/1565))
* **attachment,yjs:** consistency sweep group 26, replaced images stay while their holder names them, replays first ([#1566](https://github.com/cellajs/cella/issues/1566))
* **frontend:** four text color steps, one group-label recipe, and a style rule that keeps them ([#1564](https://github.com/cellajs/cella/issues/1564))
* **shared:** consistency sweep group 34, one channel order in the permission engine, one regex escape ([#1562](https://github.com/cellajs/cella/issues/1562))
* **auth:** consistency sweep group 21, verification links spent once, state cookies cleared, provider deadlines ([#1561](https://github.com/cellajs/cella/issues/1561))
* **backend:** consistency sweep group 31, deployed databases get the retention job, one migration sequence ([#1556](https://github.com/cellajs/cella/issues/1556))
* **notification,push,system:** consistency sweep group 25, the inbox shows the newest rows, admin saves keep the name ([#1554](https://github.com/cellajs/cella/issues/1554))
* **infra:** the deploy path writes no secret, builds trust no push from before a rotation, rotations deploy ([#1549](https://github.com/cellajs/cella/issues/1549))

### 🎉 New features

* **auth:** step-up mails a code, API keys and consent need a second factor ([#1565](https://github.com/cellajs/cella/issues/1565)) ([c5df0aa](https://github.com/cellajs/cella/commit/c5df0aa6e0957ef2e987e1ac93b3b461c1e10abd))
* **docs:** llms.txt from the docs pages, and the docs cut by 30% ([#1585](https://github.com/cellajs/cella/issues/1585)) ([a58930a](https://github.com/cellajs/cella/commit/a58930a6aaa5a974b9991d7c0d68e6454151bb60))
* **docs:** the pages table edits without reloading the app, and shows each page's size ([#1578](https://github.com/cellajs/cella/issues/1578)) ([37181aa](https://github.com/cellajs/cella/commit/37181aa70bf809732db5a9507e2689a749f718eb))
* **emails:** request details, address-proven invitations, one text per job, unsubscribe on POST and dark mode ([#1571](https://github.com/cellajs/cella/issues/1571)) ([2f35d54](https://github.com/cellajs/cella/commit/2f35d5497600541894de97a4f646125d91f82f7b))
* **frontend:** buttons follow shadcn base-vega, plain and none variants removed ([#1568](https://github.com/cellajs/cella/issues/1568)) ([a265537](https://github.com/cellajs/cella/commit/a26553773dd5daaea98d86d7ca8443ea8209b63f))
* **frontend:** four text color steps, one group-label recipe, and a style rule that keeps them ([#1564](https://github.com/cellajs/cella/issues/1564)) ([e15a0f7](https://github.com/cellajs/cella/commit/e15a0f7df5d180bcd2df36bffe7bc5303d11fd89))
* **stream:** change and signal frames, membership and the inbox as signals ([#1583](https://github.com/cellajs/cella/issues/1583)). ([4112423](https://github.com/cellajs/cella/commit/41124238e448bbfe8bb0e89932a5eb36a01fcac0))


### 🐞 Bug fixes

* **attachment,yjs:** consistency sweep group 26, replaced images stay while their holder names them, replays first ([#1566](https://github.com/cellajs/cella/issues/1566)) ([a794c3a](https://github.com/cellajs/cella/commit/a794c3acffd09a30d771e0e8f9371bf4bf6d8a91))
* **auth:** consistency sweep group 21, verification links spent once, state cookies cleared, provider deadlines ([#1561](https://github.com/cellajs/cella/issues/1561)) ([2645184](https://github.com/cellajs/cella/commit/26451845df646ce00ad346cc8e1513894ee6c67d))
* **auth:** consistency sweep group 22, no false deleted mails, passkey responses drop counter, holder names ([#1560](https://github.com/cellajs/cella/issues/1560)) ([d27f6ea](https://github.com/cellajs/cella/commit/d27f6ea6701cbe9ce3dae28b5556006e1f34b7b6))
* **backend:** consistency sweep group 31, deployed databases get the retention job, one migration sequence ([#1556](https://github.com/cellajs/cella/issues/1556)) ([4e6621e](https://github.com/cellajs/cella/commit/4e6621e54ebafb3fc6bdc5c75a9f0ef7f1fb877a))
* **cdc:** consistency sweep group 32, failures outlive a late flush, lost-slot rebuilds are retried, API-led shutdown ([#1577](https://github.com/cellajs/cella/issues/1577)) ([321a512](https://github.com/cellajs/cella/commit/321a5126e2c7eba5e2fda9426c08fb4c204c92c4))
* consistency sweep leftovers, SSO pointer mail, suspended tenants refuse materialize, quota counts rows ([#1586](https://github.com/cellajs/cella/issues/1586)) ([a875c1c](https://github.com/cellajs/cella/commit/a875c1cf40bbc9934985d5d252f828c8ac333f50))
* **entities,organization:** consistency sweep group 24, catchup hints reach apps without leaking ids, stream topics ([#1567](https://github.com/cellajs/cella/issues/1567)) ([11e47bd](https://github.com/cellajs/cella/commit/11e47bdec7f7c0b33c44ff38e517570460695381))
* **entities:** the deleted-storage cleanup keeps a file its organization image still names ([#1574](https://github.com/cellajs/cella/issues/1574)) ([747fa75](https://github.com/cellajs/cella/commit/747fa75b8532bd8b2d3287b43df01070aa968702))
* **frontend:** no offline blink after resume, connectivity owns recovery, mutations keep their offline defaults ([#1587](https://github.com/cellajs/cella/issues/1587)) ([dced2e6](https://github.com/cellajs/cella/commit/dced2e68e5b0be9ee309c0d7fdce2626bb3f052a))
* **infra:** an existing stack migrates in place, and production joins the runner ([#1543](https://github.com/cellajs/cella/issues/1543)) ([c6c87c7](https://github.com/cellajs/cella/commit/c6c87c7f67dda3337441906d1469823c1d7b3661))
* **infra:** storage and operator-identity tests pass in an app not named cella ([#1547](https://github.com/cellajs/cella/issues/1547)) ([45dd25e](https://github.com/cellajs/cella/commit/45dd25eb4fa30488b6575f447a3362fdd10337c9))
* **memberships,seen:** consistency sweep group 23, invitation answers stop leaking the org row, seat quota fixes ([#1563](https://github.com/cellajs/cella/issues/1563)) ([e263381](https://github.com/cellajs/cella/commit/e2633813969352ab12c248a0c168411a0c6da2bc))
* **middlewares,permissions:** consistency sweep group 29, detail cache keyed by row id, concurrent misses answer ([#1576](https://github.com/cellajs/cella/issues/1576)) ([45685f0](https://github.com/cellajs/cella/commit/45685f0343970620653c5f5ee7374d6726b026d8))
* **notification,push,system:** consistency sweep group 25, the inbox shows the newest rows, admin saves keep the name ([#1554](https://github.com/cellajs/cella/issues/1554)) ([d93f75f](https://github.com/cellajs/cella/commit/d93f75fa1176b0457687c3a56cdf5c0f29fb13f1))
* **oauth-server,tenants:** consistency sweep group 27, consent bodies parse, the sweep keeps restored tenants ([#1570](https://github.com/cellajs/cella/issues/1570)) ([e8ce5cf](https://github.com/cellajs/cella/commit/e8ce5cff9db52689e506cef91551a90735eb98da))
* **schemas:** the slug pattern no longer backtracks exponentially on a refused slug ([#1555](https://github.com/cellajs/cella/issues/1555)) ([7c81d98](https://github.com/cellajs/cella/commit/7c81d98f9f15a9cd4bce8cfadb024e28fa9d8315))
* **shared:** consistency sweep group 35, browsers read OAUTH_URL, one telemetry resource, row location on the hierarchy ([#1559](https://github.com/cellajs/cella/issues/1559)) ([3afd2d4](https://github.com/cellajs/cella/commit/3afd2d475e71e9f1d3d53ad321cd820f6b820858))
* **shared:** consistency sweep group 36, style rules refuse what AGENTS.md refuses, commit bodies cannot skip headers ([#1579](https://github.com/cellajs/cella/issues/1579)) ([f415143](https://github.com/cellajs/cella/commit/f415143ffab20b0ea5eb6ff88cb39e1391ca9e72))
* **user,me,mcp:** consistency sweep group 28, admins list users, atomic account deletion, MCP batches answer each call ([#1572](https://github.com/cellajs/cella/issues/1572)) ([5873ad4](https://github.com/cellajs/cella/commit/5873ad46f261d326f9d8434e30b0f628ceaf945b))
* **yjs:** consistency sweep group 33, joining editors keep peers updates, API-led shutdown, one RLS round trip ([#1580](https://github.com/cellajs/cella/issues/1580)) ([dd18470](https://github.com/cellajs/cella/commit/dd18470b5311a482bf59dbc5514836aae617ccae))


### 🔧 Small improvements

* **auth,oauth-server,guards:** consistency sweep follow-up, cross-group names, MCP and OAuth stop with the API ([#1582](https://github.com/cellajs/cella/issues/1582)) ([8ee9173](https://github.com/cellajs/cella/commit/8ee9173aaaa0132b046d18d35a082aabf9f6ce82))
* **db,core,schemas:** consistency sweep group 30, spec examples parse, one database type, dead refinements go ([#1558](https://github.com/cellajs/cella/issues/1558)) ([e6ece12](https://github.com/cellajs/cella/commit/e6ece1291e463e5fba6137223b0c8877bb853e81))
* **frontend:** consistency follow-up: one row key, cells press once, one secret box, one invite opener ([#1553](https://github.com/cellajs/cella/issues/1553)) ([ef9dd06](https://github.com/cellajs/cella/commit/ef9dd06e633f2ae2d36631be2b3841dc7ce98c7d))
* **frontend:** React smell sweep: bugs, typed channel lists, compiler gate ([#1548](https://github.com/cellajs/cella/issues/1548)) ([dba99e3](https://github.com/cellajs/cella/commit/dba99e3b9f5cb891fb44ce6d3232f7330a2b6a3e))
* **infra:** the deploy path writes no secret, builds trust no push from before a rotation, rotations deploy ([#1549](https://github.com/cellajs/cella/issues/1549)) ([8a9048e](https://github.com/cellajs/cella/commit/8a9048e29845842ed5423eb3970c8015a6502aa3))
* **navigation:** one menu reorder, row depth from its list, one nav sheet opener ([#1551](https://github.com/cellajs/cella/issues/1551)) ([8cdb910](https://github.com/cellajs/cella/commit/8cdb9100861c15f19e1905e24e3c636714d75dc7))
* **shared:** consistency sweep group 34, one channel order in the permission engine, one regex escape ([#1562](https://github.com/cellajs/cella/issues/1562)) ([e327489](https://github.com/cellajs/cella/commit/e327489e73b1c61aa4abc30f50ba86c608c942a3))


### 📖 Documentation

* no operations group, deployment and authentication split into child pages ([#1573](https://github.com/cellajs/cella/issues/1573)) ([7843cb7](https://github.com/cellajs/cella/commit/7843cb706d0862e0aa0beb6e53ff4877699b4e9c))
* sidebar groups for the sync engine, security, interoperability and operations ([#1569](https://github.com/cellajs/cella/issues/1569)) ([772c86b](https://github.com/cellajs/cella/commit/772c86b3ade75bda91c9b743a6173508b752fc1d))
* the new entity guide becomes the add-entity skill ([#1581](https://github.com/cellajs/cella/issues/1581)) ([381c22d](https://github.com/cellajs/cella/commit/381c22de890c9a368fd1efec53d037c77fcd786c))


### 🧹 Chores

* **deps:** update hono, i18next, maplibre-gl and @cellajs/cli 0.5.0 ([#1546](https://github.com/cellajs/cella/issues/1546)) ([a874d18](https://github.com/cellajs/cella/commit/a874d1872e66c04e6af1aec36b8674fd6ca72679))
* **infra:** docs, messages and the runner pin say what the code does ([#1550](https://github.com/cellajs/cella/issues/1550)) ([d4fa63d](https://github.com/cellajs/cella/commit/d4fa63d0d77655f5bcd013232e6fbd820a98b2ba))
* ui tuning: edited cells show their save, middle cuts for long values, field hover edges, viewer zoom ([#1557](https://github.com/cellajs/cella/issues/1557)) ([9cf5392](https://github.com/cellajs/cella/commit/9cf539290305847fbcfb345ea2209f71d411ae19))
* ui tuning: info alerts, floating layers inside sheets, menu archive motion, popconfirm width ([#1545](https://github.com/cellajs/cella/issues/1545)) ([4a1be27](https://github.com/cellajs/cella/commit/4a1be279c0cc34f69ae9bfade6be08a4698eae22))
* ui tuning: offline access always on, offline files in preferences, friendlier errors ([#1552](https://github.com/cellajs/cella/issues/1552)) ([8cb31e5](https://github.com/cellajs/cella/commit/8cb31e548a0948f9318f49c2f785d91d87fdf550))
* ui tuning: overscroll bounce on the board and nested scrollers ([#1584](https://github.com/cellajs/cella/issues/1584)) ([6144961](https://github.com/cellajs/cella/commit/614496174d9776245e0df279dbd8fe1c6df88712))
* ui tuning: panel status dot waits for the collapse, footer links line up with their heading ([#1588](https://github.com/cellajs/cella/issues/1588)) ([0f68952](https://github.com/cellajs/cella/commit/0f689522f5dabdd6cc39b0bba635365c420ec063))
* **ui:** tuning, checkmark sized by class, editor field frame fills with the editable area ([#1575](https://github.com/cellajs/cella/issues/1575)) ([99770ab](https://github.com/cellajs/cella/commit/99770abcf7c78d647372b01fcd0cbba43d23a863))

## [0.25.0](https://github.com/cellajs/cella/compare/0.24.0...0.25.0) (2026-10-26)


### ⚠ BREAKING CHANGES

* ui tuning: a navigation config, docked selection confirms, one unblurred scrim, inline dialogs dim the page ([#1541](https://github.com/cellajs/cella/issues/1541))
* **infra:** deploys run inside the organization, and GitHub holds no Scaleway key ([#1370](https://github.com/cellajs/cella/issues/1370))
* **navigation:** an organization rail mode, with a button per organization and a mobile switcher ([#1533](https://github.com/cellajs/cella/issues/1533))
* one error response table, a closed AppError status set, and guard order checked at load ([#1531](https://github.com/cellajs/cella/issues/1531))
* migration notes become alignments, and start empty ([#1519](https://github.com/cellajs/cella/issues/1519))

### 🎉 New features

* **attachment:** the offline files slider draws what is stored and asks before a lower tier removes files ([#1522](https://github.com/cellajs/cella/issues/1522)) ([a0aa1e1](https://github.com/cellajs/cella/commit/a0aa1e12b641d8347b8878c7d8647aaa3dcc6899))
* **infra:** deploys run inside the organization, and GitHub holds no Scaleway key ([#1370](https://github.com/cellajs/cella/issues/1370)) ([6abad48](https://github.com/cellajs/cella/commit/6abad482702757e86cb024b2fb1e713160c95a68))
* **navigation:** an organization rail mode, with a button per organization and a mobile switcher ([#1533](https://github.com/cellajs/cella/issues/1533)) ([2e50814](https://github.com/cellajs/cella/commit/2e5081425a3fb5519ded313bac5f0d549ae54fd4))


### 🐞 Bug fixes

* **data-grid:** the React Compiler compiles DataGrid, plus upstream beta.63 fixes ([#1540](https://github.com/cellajs/cella/issues/1540)) ([6ba65db](https://github.com/cellajs/cella/commit/6ba65db784eebd8ab97c4ea5e0f9dc4648526b8b))


### 🔧 Small improvements

* migration notes become alignments, and start empty ([#1519](https://github.com/cellajs/cella/issues/1519)) ([b374861](https://github.com/cellajs/cella/commit/b374861b94298005aef0b7b0a2c95b5515879a21))
* one error response table, a closed AppError status set, and guard order checked at load ([#1531](https://github.com/cellajs/cella/issues/1531)) ([88272a4](https://github.com/cellajs/cella/commit/88272a454450ace80a09933d23843884549d0c86))


### 🧹 Chores

* **deps:** update frontend, infra and root dependencies, pnpm 11.28.8 ([#1537](https://github.com/cellajs/cella/issues/1537)) ([71eede1](https://github.com/cellajs/cella/commit/71eede1e08b5f8038b031a2525a932acb8d36ed6))
* **infra:** staging follows infra-rewrite until the infra rewrite lands ([#1528](https://github.com/cellajs/cella/issues/1528)) ([fe4c762](https://github.com/cellajs/cella/commit/fe4c762615b21585076b9ee80c448ceb053d7796))
* ui tuning: a navigation config, docked selection confirms, one unblurred scrim, inline dialogs dim the page ([#1541](https://github.com/cellajs/cella/issues/1541)) ([72e1481](https://github.com/cellajs/cella/commit/72e14812ff364ffe8cd7489290476aa445424350))
* ui tuning: grid/table view toggle, picked sorts carry their order, tile row hover, bigger clear tap target ([#1534](https://github.com/cellajs/cella/issues/1534)) ([d490b3d](https://github.com/cellajs/cella/commit/d490b3da3837d6cc6a1ae09ec3855a3687409693))
* ui tuning: home tile lists create their channels, the app icon leads only organization buttons ([#1542](https://github.com/cellajs/cella/issues/1542)) ([9becdb6](https://github.com/cellajs/cella/commit/9becdb64d05b5e03117eb5d6a82239ce7e42ab80))

## [0.24.0](https://github.com/cellajs/cella/compare/0.23.0...0.24.0) (2026-10-25)


### ⚠ BREAKING CHANGES

* **db:** migration snapshots are stored as diffs, backend/drizzle shrinks from 13 MB to 2.4 MB ([#1515](https://github.com/cellajs/cella/issues/1515))

### 🔧 Small improvements

* **db:** side-effect verification checks each kind of object in one query, at a fifth of the size ([#1518](https://github.com/cellajs/cella/issues/1518)) ([d865f33](https://github.com/cellajs/cella/commit/d865f3371c9afee033f163390935042a99dd687e))


### 🧹 Chores

* **db:** migration snapshots are stored as diffs, backend/drizzle shrinks from 13 MB to 2.4 MB ([#1515](https://github.com/cellajs/cella/issues/1515)) ([3dcf39c](https://github.com/cellajs/cella/commit/3dcf39c9e6110094cfe1292d7ff64076d4bff996))
* tuning bundle: features page refresh, a prose rule against "authoritative", Markdown owes no migration note ([#1517](https://github.com/cellajs/cella/issues/1517)) ([866507c](https://github.com/cellajs/cella/commit/866507cdb7b7edf50a18ffbf4baa6dea969a70e7))

## [0.23.0](https://github.com/cellajs/cella/compare/0.22.0...0.23.0) (2026-10-24)


### ⚠ BREAKING CHANGES

* test suites run in parallel on the release PR, ci-passed is the one required check ([#1512](https://github.com/cellajs/cella/issues/1512))
* actors registers as a module, so its docs tag comes from the module registry ([#1513](https://github.com/cellajs/cella/issues/1513))

### 🐞 Bug fixes

* **attachment:** the create-body mock names the attachment's home channel where it lives below the organization ([#1509](https://github.com/cellajs/cella/issues/1509)) ([1f3acfc](https://github.com/cellajs/cella/commit/1f3acfc0d7a9b8695ba934c2b5103a7f97f15087))
* **locales:** relative dates in Dutch say geleden ([#1510](https://github.com/cellajs/cella/issues/1510)) ([f675ed5](https://github.com/cellajs/cella/commit/f675ed59c54d92267c05458066cc8dd66d88bd86))
* **user:** invite search chips remove without opening the picker ([#1514](https://github.com/cellajs/cella/issues/1514)) ([3d56cca](https://github.com/cellajs/cella/commit/3d56ccac456a144d4ecd6a8a164da1ffcf2d01b4))


### 🔧 Small improvements

* actors registers as a module, so its docs tag comes from the module registry ([#1513](https://github.com/cellajs/cella/issues/1513)) ([baaee18](https://github.com/cellajs/cella/commit/baaee18ff501ad3f9cc305f41a75e47396f33387))


### 🏗️ Build & deps

* test suites run in parallel on the release PR, ci-passed is the one required check ([#1512](https://github.com/cellajs/cella/issues/1512)) ([e604fa7](https://github.com/cellajs/cella/commit/e604fa7075441cbc4055e26cc088ad4b99c23213))


### 🧪 Tests

* **yjs:** relay integration tests join their member to the attachment home, as the backend suites do since [#1507](https://github.com/cellajs/cella/issues/1507) ([#1508](https://github.com/cellajs/cella/issues/1508)) ([c689d23](https://github.com/cellajs/cella/commit/c689d23cf881d7b8643ef392efb6a5c60cdc6994))

## [0.22.0](https://github.com/cellajs/cella/compare/0.21.0...0.22.0) (2026-10-24)


### ⚠ BREAKING CHANGES

* **a11y:** one reorder handle: arrow keys on every grip, a move menu with increased contrast ([#1505](https://github.com/cellajs/cella/issues/1505))
* tuning bundle: confirmations open inside their menu, phone search fills to the keyboard, dependency updates ([#1504](https://github.com/cellajs/cella/issues/1504))
* every request array and record has a size limit, so a body of failing elements costs one validation issue ([#1503](https://github.com/cellajs/cella/issues/1503))
* replaced images leave storage, a deleted account keeps no activity times, and compaction stores no deleted text ([#1498](https://github.com/cellajs/cella/issues/1498))
* tuning bundle: sign-in methods as dated tiles, magic links for known browsers, only org admins elevated ([#1497](https://github.com/cellajs/cella/issues/1497))
* **frontend:** an app's own styles live in app.css, so tailwind.css syncs, and marketing routes stay app-owned ([#1496](https://github.com/cellajs/cella/issues/1496))
* **docs:** a Markdown link label holds no inline code, and pnpm style fails on one ([#1495](https://github.com/cellajs/cella/issues/1495))
* uploads stay in the uploader's folder, deleted files leave storage, and devices choose their offline files ([#1493](https://github.com/cellajs/cella/issues/1493))

### 🎉 New features

* uploads stay in the uploader's folder, deleted files leave storage, and devices choose their offline files ([#1493](https://github.com/cellajs/cella/issues/1493)) ([79cd742](https://github.com/cellajs/cella/commit/79cd7422e69d3bd3987ee7f9257de4e121733d3b))


### 🐞 Bug fixes

* **a11y:** one reorder handle: arrow keys on every grip, a move menu with increased contrast ([#1505](https://github.com/cellajs/cella/issues/1505)) ([43e76bd](https://github.com/cellajs/cella/commit/43e76bda1bc97b4a35e51911080493c01bb74d4c))
* every request array and record has a size limit, so a body of failing elements costs one validation issue ([#1503](https://github.com/cellajs/cella/issues/1503)) ([b08f11d](https://github.com/cellajs/cella/commit/b08f11df2b50ffad583af37ea9c19fcc50f50aa6))
* replaced images leave storage, a deleted account keeps no activity times, and compaction stores no deleted text ([#1498](https://github.com/cellajs/cella/issues/1498)) ([9bebd4c](https://github.com/cellajs/cella/commit/9bebd4cc4405ce92991f2818795ac55c0e865d95))
* the MFA page finds its account by the challenge cookie, and an error page keeps its title while navigating away ([#1502](https://github.com/cellajs/cella/issues/1502)) ([7ef9fcf](https://github.com/cellajs/cella/commit/7ef9fcf071b565e975955d58f86e4483bd7ea33d))


### 🔧 Small improvements

* **frontend:** an app's own styles live in app.css, so tailwind.css syncs, and marketing routes stay app-owned ([#1496](https://github.com/cellajs/cella/issues/1496)) ([5fe30ec](https://github.com/cellajs/cella/commit/5fe30ec2b44852f369e565d0d25b532cc10a7848))


### 🧹 Chores

* **docs:** a Markdown link label holds no inline code, and pnpm style fails on one ([#1495](https://github.com/cellajs/cella/issues/1495)) ([1175c3b](https://github.com/cellajs/cella/commit/1175c3bc7a900f48c96a2260220daf99519c1a17))
* tuning bundle: confirmations open inside their menu, phone search fills to the keyboard, dependency updates ([#1504](https://github.com/cellajs/cella/issues/1504)) ([11239ac](https://github.com/cellajs/cella/commit/11239ac8cafc66a02385bfe09e0fd8fd5e20d6fb))
* tuning bundle: shorter sync engine and architecture docs, contact links underlined, a published org in shots ([#1506](https://github.com/cellajs/cella/issues/1506)) ([de41803](https://github.com/cellajs/cella/commit/de418035c1df6046588a4d2a4248d89891be7971))
* tuning bundle: sign-in methods as dated tiles, magic links for known browsers, only org admins elevated ([#1497](https://github.com/cellajs/cella/issues/1497)) ([5e4c7a9](https://github.com/cellajs/cella/commit/5e4c7a9967a3551cb0551f578de49ee93fd25c7a))


### 🧪 Tests

* security suites join their members to the attachment home, so they hold where only org admins are elevated ([#1507](https://github.com/cellajs/cella/issues/1507)) ([f92fe8a](https://github.com/cellajs/cella/commit/f92fe8ada2925c4137cdc09703cb06c4c782285e))

## [0.21.0](https://github.com/cellajs/cella/compare/0.20.0...0.21.0) (2026-10-23)


### ⚠ BREAKING CHANGES

* **backend:** tenant reads open in one round trip, read their RLS settings once, and attachments page from an index ([#1490](https://github.com/cellajs/cella/issues/1490))
* tuning bundle: Inter font, phone-native chrome, OpenAPI spec cleanup and UI fixes ([#1488](https://github.com/cellajs/cella/issues/1488))
* channels declare drafts in the hierarchy, and an organization can start as a draft and be published ([#1485](https://github.com/cellajs/cella/issues/1485))
* the names and paths the consistency sweep held back for the forks change in one step ([#1484](https://github.com/cellajs/cella/issues/1484))
* **backend:** emails render without a re-parse, safer Web Push sending, 11 fewer packages ([#1452](https://github.com/cellajs/cella/issues/1452))
* consistency sweep, all 20 stacked PRs in one branch for manual testing, net -3,177 lines ([#1481](https://github.com/cellajs/cella/issues/1481))
* ConfirmText is NamedText and sheets name their entity; the route guards are documented once ([#1482](https://github.com/cellajs/cella/issues/1482))
* one vocabulary for row stamps: auditColumns, ActorRef writers, a public flag, ISO timestamps ([#1451](https://github.com/cellajs/cella/issues/1451))
* **backend:** rolldown builds the services, and CI boots what it built ([#1453](https://github.com/cellajs/cella/issues/1453))
* forms say in plain words what a field needs, and ask less ([#1440](https://github.com/cellajs/cella/issues/1440))
* **frontend:** a slug rewrite keeps the route below it, so a notification link reaches its channel ([#1444](https://github.com/cellajs/cella/issues/1444))
* **deps:** 614 fewer packages, lighter images and boot path: react-doctor, serwist, SigV4, lefthook ([#1439](https://github.com/cellajs/cella/issues/1439))
* **bench:** own load runner replaces Artillery ([#1437](https://github.com/cellajs/cella/issues/1437))
* range reads take afterSeq and untilSeq, and list paging params are integers ([#1432](https://github.com/cellajs/cella/issues/1432))

### 🎉 New features

* **bench:** own load runner replaces Artillery ([#1437](https://github.com/cellajs/cella/issues/1437)) ([409f19d](https://github.com/cellajs/cella/commit/409f19d12729ccc9bd35d42518995e4a4d300ef3))
* channels declare drafts in the hierarchy, and an organization can start as a draft and be published ([#1485](https://github.com/cellajs/cella/issues/1485)) ([7bf6aa8](https://github.com/cellajs/cella/commit/7bf6aa8ab89dae1f0140c2e1a624c773252147be))
* forms say in plain words what a field needs, and ask less ([#1440](https://github.com/cellajs/cella/issues/1440)) ([88acbc9](https://github.com/cellajs/cella/commit/88acbc903e3ba05e12d868326f307fd225d22abf))
* range reads take afterSeq and untilSeq, and list paging params are integers ([#1432](https://github.com/cellajs/cella/issues/1432)) ([691c346](https://github.com/cellajs/cella/commit/691c346ae9daf6794a0e037bf387971ad99a5115))
* the menu's organization section starts collapsed beside other sections, and the edit tenant sheet names its tenant ([#1491](https://github.com/cellajs/cella/issues/1491)) ([4f624fa](https://github.com/cellajs/cella/commit/4f624faf2aa65586ba63e5abf10ccb3efc07d94e))


### 🐞 Bug fixes

* **attachment:** an offline upload reaches other devices once it uploads, and until then they see whose device has it ([#1430](https://github.com/cellajs/cella/issues/1430)) ([eb4d2c0](https://github.com/cellajs/cella/commit/eb4d2c0560ce0309ce1b51c8685bf64ac8854038))
* **backend:** `pnpm s3:cors` adds origins to the shared buckets and prints the list they then allow ([#1427](https://github.com/cellajs/cella/issues/1427)) ([2b6c304](https://github.com/cellajs/cella/commit/2b6c3048d4f9fb4ee0b07eb4ccf3608759ed36c0))
* **cdc:** the counter upsert test reads drizzle rc.5 query chunks ([#1489](https://github.com/cellajs/cella/issues/1489)) ([58a76d7](https://github.com/cellajs/cella/commit/58a76d7368a43d4b2b5ee93f4f406792642cf2f7))
* **frontend:** a deployed page on another host than frontendUrl goes there before it renders ([#1421](https://github.com/cellajs/cella/issues/1421)) ([0d77d64](https://github.com/cellajs/cella/commit/0d77d6483a2a3b1ce996ce7cbb4b6fa674be5411))
* **frontend:** a dropdown sheet with a search field sits above the on-screen keyboard, and iOS no longer zooms into that field ([#1435](https://github.com/cellajs/cella/issues/1435)) ([82f324f](https://github.com/cellajs/cella/commit/82f324f91024b74b6ce4d418fb25df4197464aa7))
* **frontend:** a PDF that cannot load shows the download placeholder in the viewer, not the page error ([#1426](https://github.com/cellajs/cella/issues/1426)) ([fe1f341](https://github.com/cellajs/cella/commit/fe1f341e9e02fc17eab74a7f828584586360761a))
* **frontend:** a slug rewrite keeps the route below it, so a notification link reaches its channel ([#1444](https://github.com/cellajs/cella/issues/1444)) ([6bc9145](https://github.com/cellajs/cella/commit/6bc91451be4e93772440ded75ac889a5c7d337cf))
* **frontend:** a tab bar opens on its active tab, so one that replaces a skeleton no longer glides in ([#1438](https://github.com/cellajs/cella/issues/1438)) ([e7fb176](https://github.com/cellajs/cella/commit/e7fb17603e8459e3fde3d728bb41da54e8b1a2dc))
* **frontend:** channel tile avatars get a translucent black ring, like their letter ([#1425](https://github.com/cellajs/cella/issues/1425)) ([5cf5dad](https://github.com/cellajs/cella/commit/5cf5dad3897b451660fb59e14ee47528c44e7bf8))
* **frontend:** channel tiles show counts from a thousand up as 1.4k, like the table count columns ([#1424](https://github.com/cellajs/cella/issues/1424)) ([b3adc1b](https://github.com/cellajs/cella/commit/b3adc1b1ee370be085c232ca68a42c23f1b2ee2c))
* **frontend:** deleting an attachment removes its file from the device ([#1447](https://github.com/cellajs/cella/issues/1447)) ([c43ac0e](https://github.com/cellajs/cella/commit/c43ac0e241209f9a41196abd2bd8ac45f655781d))
* **frontend:** leaving another host clears its service workers and caches, and a loopback preview stays put ([#1423](https://github.com/cellajs/cella/issues/1423)) ([35144ed](https://github.com/cellajs/cella/commit/35144ede68e87e85ecb21f35df99ce9e767e0c4b))
* **frontend:** MFA notice reads Setup MFA, phones scale text to 19px ([#1441](https://github.com/cellajs/cella/issues/1441)) ([a77695b](https://github.com/cellajs/cella/commit/a77695b30dbc88e6b9381dd8acc2e453ee7930a0))
* **infra:** a refreshing apply keeps the load balancer's acls, which the frontends no longer rewrite ([#1382](https://github.com/cellajs/cella/issues/1382)) ([ea3bdfa](https://github.com/cellajs/cella/commit/ea3bdfa2e81a9f64f8a5e07f4e91a25734d941e3))
* **infra:** the backend VM receives the Transloadit key and secret, so deployed uploads reach the bucket ([#1429](https://github.com/cellajs/cella/issues/1429)) ([1abfcd2](https://github.com/cellajs/cella/commit/1abfcd2e1703a0f649beadedba0ca37b1931e126))
* **infra:** the frontend proxy runs Caddy 2.11, installs run pnpm 11.28.7 and Node moves to 26.12.1, each a security fix ([#1457](https://github.com/cellajs/cella/issues/1457)) ([4a7c1fc](https://github.com/cellajs/cella/commit/4a7c1fc25107c67bcc230c15084f206ea4578cc2))
* **sdk:** component schemas sort by the owner tag kind, not the misspelt ownership ([#1464](https://github.com/cellajs/cella/issues/1464)) ([ee3b0ec](https://github.com/cellajs/cella/commit/ee3b0ec9323fcfddd1bf108afc392dc9b444a615))


### 🔧 Small improvements

* **a11y:** keep the checks that decide something ([#1436](https://github.com/cellajs/cella/issues/1436)) ([75e58e3](https://github.com/cellajs/cella/commit/75e58e33efa01cdd4ff2d6c89b095ee1feddceeb))
* **backend:** emails render without a re-parse, safer Web Push sending, 11 fewer packages ([#1452](https://github.com/cellajs/cella/issues/1452)) ([8651239](https://github.com/cellajs/cella/commit/8651239e16e7a6b8b560f099ac63544eceaa9205))
* **backend:** tenant reads open in one round trip, read their RLS settings once, and attachments page from an index ([#1490](https://github.com/cellajs/cella/issues/1490)) ([362dc17](https://github.com/cellajs/cella/commit/362dc1768355f6ebc46dcbc13154b4c5bfaccc84))
* ConfirmText is NamedText and sheets name their entity; the route guards are documented once ([#1482](https://github.com/cellajs/cella/issues/1482)) ([a41ef29](https://github.com/cellajs/cella/commit/a41ef29c4673f2ec18ed26428649a8d51c247c94))
* consistency sweep, all 20 stacked PRs in one branch for manual testing, net -3,177 lines ([#1481](https://github.com/cellajs/cella/issues/1481)) ([6e886c9](https://github.com/cellajs/cella/commit/6e886c91d1b3b94788790a6741e258e5ff5da6dd))
* **frontend:** ship the 6 grammars the app highlights, not 255 ([#1442](https://github.com/cellajs/cella/issues/1442)) ([09275e6](https://github.com/cellajs/cella/commit/09275e6cb0ce8bce09774696f1ed15b0e9545175))
* **frontend:** the mobile docs sidebar starts sliding sooner when it opens and when a link in it is tapped ([#1443](https://github.com/cellajs/cella/issues/1443)) ([fd104fa](https://github.com/cellajs/cella/commit/fd104fa5370e7cffcda3aa81a054824c33448a1d))
* one vocabulary for row stamps: auditColumns, ActorRef writers, a public flag, ISO timestamps ([#1451](https://github.com/cellajs/cella/issues/1451)) ([01d6140](https://github.com/cellajs/cella/commit/01d6140b93132f2ca2c8c046eaf7603b2e3525e7))
* the names and paths the consistency sweep held back for the forks change in one step ([#1484](https://github.com/cellajs/cella/issues/1484)) ([a56973b](https://github.com/cellajs/cella/commit/a56973becd99aefd39c4cdd94515c03912e1cc8f))


### 📖 Documentation

* **agents:** a test earns its place for four reasons, and a perf or UI PR adds none by default ([#1445](https://github.com/cellajs/cella/issues/1445)) ([302bf7c](https://github.com/cellajs/cella/commit/302bf7c9a838772fdf96ada41986dda18f30bc13))
* **agents:** a test is judged by its assertion, not by its count ([#1455](https://github.com/cellajs/cella/issues/1455)) ([5535fa4](https://github.com/cellajs/cella/commit/5535fa467f221aed30ffa69c5c4d83cd53c751fc))
* **skills:** the consistency sweep's Tailwind pass names the icon shrink trap ([#1483](https://github.com/cellajs/cella/issues/1483)) ([f58434d](https://github.com/cellajs/cella/commit/f58434d297046c9b52340eae2dc67e8ef47bbadf))


### 🏗️ Build & deps

* **backend:** rolldown builds the services, and CI boots what it built ([#1453](https://github.com/cellajs/cella/issues/1453)) ([27a663d](https://github.com/cellajs/cella/commit/27a663d50ffdbc362aa48001243366d01a5a3b7c))


### 🧹 Chores

* **deps:** 614 fewer packages, lighter images and boot path: react-doctor, serwist, SigV4, lefthook ([#1439](https://github.com/cellajs/cella/issues/1439)) ([1a0854c](https://github.com/cellajs/cella/commit/1a0854cf332ac39f7f0085e98256cd529cfc85be))
* **deps:** dependency updates, servers on OpenTelemetry 3.0 ([#1450](https://github.com/cellajs/cella/issues/1450)) ([cf5d456](https://github.com/cellajs/cella/commit/cf5d45667309fa6dd15bcc86d4dcfb404bccd1e5))
* **deps:** drizzle-orm 1.0.0-rc.5, and a failed query's error no longer carries its values ([#1487](https://github.com/cellajs/cella/issues/1487)) ([6b44f70](https://github.com/cellajs/cella/commit/6b44f7086bb9666bfb1175e42bafeef5f2443112))
* **deps:** pnpm cella audit stops offering typescript 7 and biome 2.6, which stay held on purpose ([#1456](https://github.com/cellajs/cella/issues/1456)) ([2cd0cf3](https://github.com/cellajs/cella/commit/2cd0cf3b8a577b5d03183abbbe02b4324a41b878))
* tuning bundle: Inter font, phone-native chrome, OpenAPI spec cleanup and UI fixes ([#1488](https://github.com/cellajs/cella/issues/1488)) ([d0cb7e0](https://github.com/cellajs/cella/commit/d0cb7e021e96f0c666f44af8cc14c6dd6f803c4d))
* ui tuning ([#1428](https://github.com/cellajs/cella/issues/1428)) ([88bbcdd](https://github.com/cellajs/cella/commit/88bbcdda929819eff2646e2a82a5ea4fb899ab66))
* ui tuning ([#1434](https://github.com/cellajs/cella/issues/1434)) ([47a55d1](https://github.com/cellajs/cella/commit/47a55d174f6cf9f6417c2f0cdea266400fb4cbe7))


### 🧪 Tests

* **frontend:** the attachment suite keeps the 25 tests that earn their place ([#1448](https://github.com/cellajs/cella/issues/1448)) ([cf6e1b3](https://github.com/cellajs/cella/commit/cf6e1b320fb189316dba6a24f8c4f0cd855980d6))
* **frontend:** the frontend suite keeps the tests that earn their place ([#1458](https://github.com/cellajs/cella/issues/1458)) ([339b17f](https://github.com/cellajs/cella/commit/339b17f78820ddae6aa13ebcccc017a8bc1ffc62))

## [0.20.0](https://github.com/cellajs/cella/compare/0.19.0...0.20.0) (2026-10-19)


### ⚠ BREAKING CHANGES

* replayed creates find their rows without the CDC worker, and other fixes the apps asked for ([#1416](https://github.com/cellajs/cella/issues/1416))

### 🎉 New features

* **search:** one text matcher for filters, database search and highlighting ([#1414](https://github.com/cellajs/cella/issues/1414)) ([b523b8f](https://github.com/cellajs/cella/commit/b523b8f4a95da4fe46c4c5171d521e1790799685))


### 🐞 Bug fixes

* replayed creates find their rows without the CDC worker, and other fixes the apps asked for ([#1416](https://github.com/cellajs/cella/issues/1416)) ([1fca2e4](https://github.com/cellajs/cella/commit/1fca2e4b3b1a338fa4ac6165ea0f09b5648441a3))
* **search:** textSearchFilter ships as a sync-breaking note with a codemod ([#1417](https://github.com/cellajs/cella/issues/1417)) ([e9632c0](https://github.com/cellajs/cella/commit/e9632c028cb2aef93b7b20cb9c85eeca7a67b1a7))


### 🔧 Small improvements

* **emails:** the preview registry holds the templates, not a copy of their sample data ([#1420](https://github.com/cellajs/cella/issues/1420)) ([01ad792](https://github.com/cellajs/cella/commit/01ad792e97141bf7c5d49e9bcec491ac88532ffe))


### 📖 Documentation

* members of an organization see each other's email address, stated where it is decided ([#1418](https://github.com/cellajs/cella/issues/1418)) ([34a2652](https://github.com/cellajs/cella/commit/34a26521b63bb3e3510275bfe25f385a79d84458))


### 🧹 Chores

* **deps:** dependency updates ([#1419](https://github.com/cellajs/cella/issues/1419)) ([da322dc](https://github.com/cellajs/cella/commit/da322dcf6dd707e454d7cfa1323e911d265d3de7))

## [0.19.0](https://github.com/cellajs/cella/compare/0.18.1...0.19.0) (2026-10-19)


### ⚠ BREAKING CHANGES

* sync PRs run the heavy CI jobs, engines.node pins Node everywhere, and upstream fixes from raak ([#1411](https://github.com/cellajs/cella/issues/1411))
* **a11y:** shortcuts need a modifier, more contrast keeps messages open, and a shorter accessibility statement ([#1412](https://github.com/cellajs/cella/issues/1412))
* **frontend:** privacy policy and terms follow the GDPR, and telemetry drops replay, cookies and IPs ([#1409](https://github.com/cellajs/cella/issues/1409))
* **frontend:** contact map on MapLibre and OpenFreeMap, without a Google Maps key ([#1408](https://github.com/cellajs/cella/issues/1408))
* **frontend:** compose channel tiles from ChannelTile parts, grids take renderTile ([#1407](https://github.com/cellajs/cella/issues/1407))
* **sync:** drop embedding usage counters; counts derive on the client ([#1398](https://github.com/cellajs/cella/issues/1398))
* the reference's small defects from projectcampus's ledger, and helpers both apps copied ([#1366](https://github.com/cellajs/cella/issues/1366))
* **permissions:** the can map counts grants above a channel, and queued mutations carry versioned variables ([#1368](https://github.com/cellajs/cella/issues/1368))
* **permissions:** single reads and batches apply the draft rule of the lists, and nine helper fixes ([#1364](https://github.com/cellajs/cella/issues/1364))
* **sync:** product placement follows the hierarchy, and template tests state the config they assume ([#1356](https://github.com/cellajs/cella/issues/1356))

### 🎉 New features

* **a11y:** shortcuts need a modifier, more contrast keeps messages open, and a shorter accessibility statement ([#1412](https://github.com/cellajs/cella/issues/1412)) ([cbc17d6](https://github.com/cellajs/cella/commit/cbc17d6df85396d435805ba2eb9f6d3ef67fdbd1))
* **frontend:** contact map on MapLibre and OpenFreeMap, without a Google Maps key ([#1408](https://github.com/cellajs/cella/issues/1408)) ([bbff156](https://github.com/cellajs/cella/commit/bbff156544e86997143613e3bec1f7441751fe59))
* **frontend:** count cells in tables abbreviate from a thousand, with the exact number on hover and in exports ([#1362](https://github.com/cellajs/cella/issues/1362)) ([5561291](https://github.com/cellajs/cella/commit/556129154ed18d82994b01e2c89b7d99d1ccfc46))
* **frontend:** privacy policy and terms follow the GDPR, and telemetry drops replay, cookies and IPs ([#1409](https://github.com/cellajs/cella/issues/1409)) ([781ba1c](https://github.com/cellajs/cella/commit/781ba1c4ec1ad8863a8e0e09a33f4d53fbf66de8))
* **frontend:** scroll viewport tab-stop opt-out, and panel separator focus as a lit bar ([#1397](https://github.com/cellajs/cella/issues/1397)) ([40b3f8e](https://github.com/cellajs/cella/commit/40b3f8e06d62573d118475213840dc4aef3f405a))
* **frontend:** table headers pin below the page's sticky bars by default ([#1369](https://github.com/cellajs/cella/issues/1369)) ([2bf1fe1](https://github.com/cellajs/cella/commit/2bf1fe19469b186ccd4172b8c52479af3d8f5a1f))
* **frontend:** the tenant sheet has a General and a Connections section, each with its own unsaved badge ([#1390](https://github.com/cellajs/cella/issues/1390)) ([2b18cc5](https://github.com/cellajs/cella/commit/2b18cc58b0c122f5558d6060d0f122efe8d30786))
* **frontend:** UI tuning: pinned title block, members last seen, preference help, shared Chip ([#1395](https://github.com/cellajs/cella/issues/1395)) ([02186db](https://github.com/cellajs/cella/commit/02186dbb4bb41c27d43a00e24ac610a4c640586a))
* **infra:** review and apply is one action, and the Owner key is asked only after the plan ([#1360](https://github.com/cellajs/cella/issues/1360)) ([f09f797](https://github.com/cellajs/cella/commit/f09f7972985e8d127065eb87cba3b9a22ee0eeda))
* **permissions:** the can map counts grants above a channel, and queued mutations carry versioned variables ([#1368](https://github.com/cellajs/cella/issues/1368)) ([4a25b49](https://github.com/cellajs/cella/commit/4a25b49d31cf15c0b9a1666063b3f1c98a08efe1))
* sync PRs run the heavy CI jobs, engines.node pins Node everywhere, and upstream fixes from raak ([#1411](https://github.com/cellajs/cella/issues/1411)) ([1d2e268](https://github.com/cellajs/cella/commit/1d2e268941e3a96127fabcde950366c24f912de7))
* **sync:** drop embedding usage counters; counts derive on the client ([#1398](https://github.com/cellajs/cella/issues/1398)) ([2037d7c](https://github.com/cellajs/cella/commit/2037d7cc2689a63152ac642cd7f2ba030fa02a62))


### 🐞 Bug fixes

* **dev:** pnpm docker returns once Postgres accepts connections, so the seed after it runs ([#1358](https://github.com/cellajs/cella/issues/1358)) ([8627715](https://github.com/cellajs/cella/commit/8627715a9bcb9e5a1bc87a426a3cb33c6686541d))
* **frontend:** comboboxes highlight the first match while typing ([#1396](https://github.com/cellajs/cella/issues/1396)) ([2b0104c](https://github.com/cellajs/cella/commit/2b0104c094187ec9b0155f0485e7370db6a9119c))
* **frontend:** history back returns to the scroll position of the tab that was left ([#1371](https://github.com/cellajs/cella/issues/1371)) ([b907221](https://github.com/cellajs/cella/commit/b907221827b5c0580082c829353c9ff29325d1a2))
* **infra:** github sync feeds a secret on stdin without a flag gh does not have ([#1373](https://github.com/cellajs/cella/issues/1373)) ([33bf964](https://github.com/cellajs/cella/commit/33bf964c9e6682c5c299eb98795d1c25e44fbe13))
* **infra:** the CLI names the IAM application whose key it asks for ([#1359](https://github.com/cellajs/cella/issues/1359)) ([60e0fd3](https://github.com/cellajs/cella/commit/60e0fd3bde000d6a6f26bcd269890809d7b1d24a))
* **infra:** the first deploy of a fresh stack runs to its machines ([#1377](https://github.com/cellajs/cella/issues/1377)) ([22c2c61](https://github.com/cellajs/cella/commit/22c2c6123cb653f8691a8fc13a6b3499a0fea8a0))
* **infra:** the secret prompt shows no character of the value ([#1376](https://github.com/cellajs/cella/issues/1376)) ([7503a59](https://github.com/cellajs/cella/commit/7503a593c505f31c170f1fe5bd41274818250d71))
* **openapi:** the spec generates on Node 26.12, and the Tenant sheet story states the sso strategy it needs ([#1406](https://github.com/cellajs/cella/issues/1406)) ([720af7d](https://github.com/cellajs/cella/commit/720af7d3aea120dc252dae6ac2b632aae0027d9e))
* **permissions:** single reads and batches apply the draft rule of the lists, and nine helper fixes ([#1364](https://github.com/cellajs/cella/issues/1364)) ([974065b](https://github.com/cellajs/cella/commit/974065babcc1c6babd598d8a57b281b958eb0e60))
* **sync:** product placement follows the hierarchy, and template tests state the config they assume ([#1356](https://github.com/cellajs/cella/issues/1356)) ([d9c633f](https://github.com/cellajs/cella/commit/d9c633f5552356fc8074397a6d0602b75767cac7))
* the reference's small defects from projectcampus's ledger, and helpers both apps copied ([#1366](https://github.com/cellajs/cella/issues/1366)) ([c053e89](https://github.com/cellajs/cella/commit/c053e8990b6e978f9644655f922235c128e0eae1))


### 🔧 Small improvements

* **frontend:** compose channel tiles from ChannelTile parts, grids take renderTile ([#1407](https://github.com/cellajs/cella/issues/1407)) ([9e85787](https://github.com/cellajs/cella/commit/9e857875cd29de8b32de099319cf3b61f95abffe))
* **frontend:** the editor, Uppy and Yjs leave the boot path again ([#1410](https://github.com/cellajs/cella/issues/1410)) ([22d7c2e](https://github.com/cellajs/cella/commit/22d7c2e3c5ce73898dd6891cbbf9b1a34bc92e6f))


### 🧹 Chores

* **deps:** dependency updates, adapted to BlockNote 0.56 and pg-logical-replication 2.6 ([#1413](https://github.com/cellajs/cella/issues/1413)) ([f577290](https://github.com/cellajs/cella/commit/f577290538c022284e449eadea1b134d316a7fc3))


### 🧪 Tests

* **frontend:** unmount the pinned-title test editors, so a late ProseMirror timer cannot fail the run ([#1405](https://github.com/cellajs/cella/issues/1405)) ([32345a4](https://github.com/cellajs/cella/commit/32345a4703c99057144035b45cf7dbd9954fce0f))

## [0.18.1](https://github.com/cellajs/cella/compare/0.18.0...0.18.1) (2026-10-10)


### 🧹 Chores

* **marketing:** the raak showcase on the About page is re-shot as WebP, plus sync page tuning ([#1353](https://github.com/cellajs/cella/issues/1353)) ([4397096](https://github.com/cellajs/cella/commit/439709637fc3972b54e85a4386dc2cf107977831))
* **marketing:** the VM in the sync diagram holds three workers, and the pills center on a phone ([#1354](https://github.com/cellajs/cella/issues/1354)) ([34e6037](https://github.com/cellajs/cella/commit/34e6037224fd52972bfb2ca04927f9a67deb9a34))

## [0.18.0](https://github.com/cellajs/cella/compare/0.17.0...0.18.0) (2026-10-09)


### ⚠ BREAKING CHANGES

* **errors:** one toast per failure, and an app adds its own error types ([#1334](https://github.com/cellajs/cella/issues/1334))
* **errors:** error toasts say what happened, and each failure answers with its own type ([#1331](https://github.com/cellajs/cella/issues/1331))

### 🎉 New features

* **bench:** each scenario checks what the stack did with its load ([#1337](https://github.com/cellajs/cella/issues/1337)) ([31a8ff7](https://github.com/cellajs/cella/commit/31a8ff76976f4bf93817a3998ce301cea5638756))
* **errors:** error toasts say what happened, and each failure answers with its own type ([#1331](https://github.com/cellajs/cella/issues/1331)) ([08bd6e2](https://github.com/cellajs/cella/commit/08bd6e289d2aa19477bf6cfb33d612544df17d63))
* **skills:** the marketing screenshots are lossless WebP, re-shot from a clean database ([#1341](https://github.com/cellajs/cella/issues/1341)) ([44a508a](https://github.com/cellajs/cella/commit/44a508ad2969d53d62fa81c774c95462b60e1e09))
* **sync:** one failure path for the CDC worker, and books it verifies and rebuilds by itself ([#1342](https://github.com/cellajs/cella/issues/1342)) ([5856fd6](https://github.com/cellajs/cella/commit/5856fd618e713cadd9bf85ac9cd9349b81115447))


### 🐞 Bug fixes

* **auth:** the points ceiling holds, a guard cache stores no stale row, last-seen is bounded ([#1340](https://github.com/cellajs/cella/issues/1340)) ([077220f](https://github.com/cellajs/cella/commit/077220f26ca0f2808a1c1eaf6325c0406f7d1060))
* **backend:** requests under /api and /mcp are answered on Node 26.11 ([#1343](https://github.com/cellajs/cella/issues/1343)) ([b6c52f4](https://github.com/cellajs/cella/commit/b6c52f41083702419c92c4bece398efb9177abbe))
* **bench:** a run fails when the stack rejects its requests ([#1336](https://github.com/cellajs/cella/issues/1336)) ([8956e28](https://github.com/cellajs/cella/commit/8956e286a64bb09867fe2aa3da0ac79685ae6f8b))
* **cdc:** a flush is recorded in one transaction, in commit order, once per event ([#1339](https://github.com/cellajs/cella/issues/1339)) ([b758e72](https://github.com/cellajs/cella/commit/b758e727eb4dfb72a758688ade30aadc827a917c))
* **cdc:** a verify or rebuild starts while changes keep arriving, plus two release-test fixes ([#1352](https://github.com/cellajs/cella/issues/1352)) ([fa2f678](https://github.com/cellajs/cella/commit/fa2f67887e14d1d80fd413b0e37f9f9978d2c97c))
* **errors:** one toast per failure, and an app adds its own error types ([#1334](https://github.com/cellajs/cella/issues/1334)) ([78c56c6](https://github.com/cellajs/cella/commit/78c56c65c9a6b9d852ad1b131e730e575e04459f))
* **otel:** logs link to their trace, export goes to any OTLP endpoint, names follow the conventions ([#1344](https://github.com/cellajs/cella/issues/1344)) ([567f42f](https://github.com/cellajs/cella/commit/567f42f8b8ce9c40d6d73ab8d69c92fe0448d1d9))
* **rate-limit:** a limit holds its window, with no block that ends inside it ([#1345](https://github.com/cellajs/cella/issues/1345)) ([58c07c5](https://github.com/cellajs/cella/commit/58c07c5df018ab09c45f4c31b35f546d7b53d7eb))
* **sync:** counts hold on a deep hierarchy, and clients fall back while no worker reads ([#1351](https://github.com/cellajs/cella/issues/1351)) ([0e48208](https://github.com/cellajs/cella/commit/0e48208c16cde72c5d31b45f336b1106c6ab1ec3))
* **sync:** overlapping edits keep their timestamps, list reads stop writing to the database ([#1338](https://github.com/cellajs/cella/issues/1338)) ([385b7a7](https://github.com/cellajs/cella/commit/385b7a7c261702b480948aa904e9235edcca8785))
* **sync:** recovery holds across a crash, a restore and a second tab; channel_counters is logged ([#1347](https://github.com/cellajs/cella/issues/1347)) ([27f8cb2](https://github.com/cellajs/cella/commit/27f8cb2d2e9818c5f768dec57e0e2ecb7c14c6ff))
* **ui:** only a user's avatar shows two initials ([#1348](https://github.com/cellajs/cella/issues/1348)) ([8012501](https://github.com/cellajs/cella/commit/8012501679804858dccffc0c5228c60c6931d10c))


### 🔧 Small improvements

* **sync:** the CDC worker does each job one way, plus the fixes the runs found ([#1349](https://github.com/cellajs/cella/issues/1349)) ([56bac60](https://github.com/cellajs/cella/commit/56bac6088774a3290cfbf224acb86ea7cb2db37f))


### 📖 Documentation

* **agents:** a PR that grows the codebase says where its lines went ([#1332](https://github.com/cellajs/cella/issues/1332)) ([29bd2ce](https://github.com/cellajs/cella/commit/29bd2cebe21ef0c57468790af45072c4dffb592b))


### 🧹 Chores

* a deps update, and a tuning pass over closed sign-up and the sync diagram ([#1335](https://github.com/cellajs/cella/issues/1335)) ([2a9c354](https://github.com/cellajs/cella/commit/2a9c354bb21bfa6a3e2ad601f4d2882df3bfa072))
* a tuning pass over auth, API keys, member tables and page chrome ([#1333](https://github.com/cellajs/cella/issues/1333)) ([73ed131](https://github.com/cellajs/cella/commit/73ed13173ceee1a897aed104691aedbd3985a9c7))
* a tuning pass over the morph entrance, feature tiles and the passkey button ([#1330](https://github.com/cellajs/cella/issues/1330)) ([6e9da11](https://github.com/cellajs/cella/commit/6e9da1172c633761b0606c16569690f3d26607c4))
* **docs:** a README explains concepts and behaviour, mechanism stays at its declaration ([#1350](https://github.com/cellajs/cella/issues/1350)) ([0e0e1f1](https://github.com/cellajs/cella/commit/0e0e1f1d3f9bb90bfb26353e95255bda5df798b3))
* remove code nothing runs, and gate the export surface ([#1328](https://github.com/cellajs/cella/issues/1328)) ([1c21d65](https://github.com/cellajs/cella/commit/1c21d657d3cbc7bc7f381dbf046656e1b7e3b469))

## [0.17.0](https://github.com/cellajs/cella/compare/0.16.0...0.17.0) (2026-10-05)


### ⚠ BREAKING CHANGES

* **a11y:** field edges rest subtle again, and more contrast becomes a setting ([#1324](https://github.com/cellajs/cella/issues/1324))
* **frontend:** a notification deep link opens a product on its own param ([#1322](https://github.com/cellajs/cella/issues/1322))
* **frontend:** one ordered list per surface ([#1320](https://github.com/cellajs/cella/issues/1320))
* **query:** imperative cache reads go through queryClient.query, and /me re-probes on a cold boot ([#1319](https://github.com/cellajs/cella/issues/1319))
* **frontend:** the -config surface, swept ([#1317](https://github.com/cellajs/cella/issues/1317))
* **sync:** patterns an app's modules could miss now fail a gate, and the replay flag sets itself ([#1316](https://github.com/cellajs/cella/issues/1316))
* **sync:** act on raak's and projectcampus's 2026-10-04 sync feedback ([#1312](https://github.com/cellajs/cella/issues/1312))

### 🎉 New features

* **a11y:** field edges rest subtle again, and more contrast becomes a setting ([#1324](https://github.com/cellajs/cella/issues/1324)) ([165dbd5](https://github.com/cellajs/cella/commit/165dbd58574e9113f7238b9539546c9b5263c629))
* **infra:** the operator CLI is one flat menu, and every action is a command ([#1315](https://github.com/cellajs/cella/issues/1315)) ([d75fdda](https://github.com/cellajs/cella/commit/d75fddac3b3cfb06809a1f70e7afb513d5b0ac81))
* **skills:** an agent re-shoots the marketing screenshots ([#1323](https://github.com/cellajs/cella/issues/1323)) ([f6468d3](https://github.com/cellajs/cella/commit/f6468d373b4630057b80dc3b4d442636532927fe))


### 🐞 Bug fixes

* a tuning pass over marketing, legal, navigation and account settings ([#1326](https://github.com/cellajs/cella/issues/1326)) ([ef396ff](https://github.com/cellajs/cella/commit/ef396ffff667993e7872759b2b3e719bbe78e544))
* **a11y:** one grip that drags and opens a move menu, for every table that reorders ([#1325](https://github.com/cellajs/cella/issues/1325)) ([c673d32](https://github.com/cellajs/cella/commit/c673d329af307d6a31f9be92e699636b837cd950))
* **config:** a new app's auth switch typechecks without the sso strategy ([#1310](https://github.com/cellajs/cella/issues/1310)) ([6a39c06](https://github.com/cellajs/cella/commit/6a39c066a30abbfb4a5b3bccaa043b4fcd3e447c))
* **infra:** the operator CLI cancels cleanly, names each action once and explains rows that cannot run ([#1314](https://github.com/cellajs/cella/issues/1314)) ([7dc46e9](https://github.com/cellajs/cella/commit/7dc46e9bcb23b498a3638af0c3760e60392f30e3))
* **sync:** act on raak's and projectcampus's 2026-10-04 sync feedback ([#1312](https://github.com/cellajs/cella/issues/1312)) ([0ab8a08](https://github.com/cellajs/cella/commit/0ab8a083e71df740d042b8f1743a166cbcdb644a))
* **sync:** patterns an app's modules could miss now fail a gate, and the replay flag sets itself ([#1316](https://github.com/cellajs/cella/issues/1316)) ([47a4b67](https://github.com/cellajs/cella/commit/47a4b673188633af5a0a84fc1e7f9eb1e20e26d6))


### 🔧 Small improvements

* **attachment:** the presigned-urls example comes from the mocks ([#1327](https://github.com/cellajs/cella/issues/1327)) ([9e81740](https://github.com/cellajs/cella/commit/9e817406c1476bc24babc0d169223d32d91cd91c))
* **frontend:** a notification deep link opens a product on its own param ([#1322](https://github.com/cellajs/cella/issues/1322)) ([e1d27eb](https://github.com/cellajs/cella/commit/e1d27eb71b5a53a978cfa88d4e88f6a36eda7cf2))
* **frontend:** one ordered list per surface ([#1320](https://github.com/cellajs/cella/issues/1320)) ([304df57](https://github.com/cellajs/cella/commit/304df577a29f8efcb75be8a1a9dc4356ff7ddbc3))
* **frontend:** the -config surface, swept ([#1317](https://github.com/cellajs/cella/issues/1317)) ([f8bb8e3](https://github.com/cellajs/cella/commit/f8bb8e34f72b56c6db69842b14eb967a87c48727))
* **query:** imperative cache reads go through queryClient.query, and /me re-probes on a cold boot ([#1319](https://github.com/cellajs/cella/issues/1319)) ([eebf5b5](https://github.com/cellajs/cella/commit/eebf5b5abc1dff302ba7658f1d6585d91b018466))


### 🏗️ Build & deps

* nightly create-flow check walks the newcomer path on a new app ([#1311](https://github.com/cellajs/cella/issues/1311)) ([4e4a3d1](https://github.com/cellajs/cella/commit/4e4a3d145a47c05d8675547572641b38d0529986))
* the create-flow nightly moves to the scaffolder's repo, so apps stop inheriting it ([#1321](https://github.com/cellajs/cella/issues/1321)) ([14517ae](https://github.com/cellajs/cella/commit/14517ae3077d2b8f76d88e36b5dcc579c550f28f))


### 🧹 Chores

* strike a config file that never worked, three files nothing imports, and gate the rest ([#1318](https://github.com/cellajs/cella/issues/1318)) ([a75a53a](https://github.com/cellajs/cella/commit/a75a53ad46d451ab9ea3bf2e07af60601fa91a85))

## [0.16.0](https://github.com/cellajs/cella/compare/0.15.0...0.16.0) (2026-10-04)


### ⚠ BREAKING CHANGES

* **a11y:** one command runs the audit, contrast is measured, ledger and scope belong to the app ([#1306](https://github.com/cellajs/cella/issues/1306))
* **frontend:** generative morph animation replaces the bg animation ([#1307](https://github.com/cellajs/cella/issues/1307))
* **db:** invitations and requests no longer point at a token ([#1295](https://github.com/cellajs/cella/issues/1295))
* **auth:** the server names the admin behind an impersonation ([#1297](https://github.com/cellajs/cella/issues/1297))

### 🎉 New features

* **a11y:** one command runs the audit, contrast is measured, ledger and scope belong to the app ([#1306](https://github.com/cellajs/cella/issues/1306)) ([8966ae1](https://github.com/cellajs/cella/commit/8966ae16caa4d40e5abe3c5f683da4481fa43e79))
* **a11y:** the accessibility statement shows the review results and offers a draft conformance report ([#1309](https://github.com/cellajs/cella/issues/1309)) ([a9f1c98](https://github.com/cellajs/cella/commit/a9f1c987366f70c9be937a84755357c8e4abd6de))
* **frontend:** generative morph animation replaces the bg animation ([#1307](https://github.com/cellajs/cella/issues/1307)) ([dfa7e9c](https://github.com/cellajs/cella/commit/dfa7e9cf694f7fee861adcaf489c095b43b7fe13))
* **skills:** description driver checks two users, offline and a relay outage ([#1299](https://github.com/cellajs/cella/issues/1299)) ([1b5b217](https://github.com/cellajs/cella/commit/1b5b217f72d7288fa546d450aab4148ec1671eed))
* **ui:** first-visit menu label on the floating nav button ([#1305](https://github.com/cellajs/cella/issues/1305)) ([fa798f8](https://github.com/cellajs/cella/commit/fa798f8aea3e30291877ac14842469bb03247de9))


### 🐞 Bug fixes

* **a11y:** leftovers from the review, reorder without dragging, menu sheet updates again ([#1304](https://github.com/cellajs/cella/issues/1304)) ([372489c](https://github.com/cellajs/cella/commit/372489c79af8e210577ab98eff19b114adafaa5c))
* **a11y:** status colors, field borders and focus ring meet contrast, plus the agent review's fixes ([#1302](https://github.com/cellajs/cella/issues/1302)) ([ee8157c](https://github.com/cellajs/cella/commit/ee8157cd4e2e5e57e63c2d326e5bec5f0696ee51))
* **auth:** the server names the admin behind an impersonation ([#1297](https://github.com/cellajs/cella/issues/1297)) ([7df4e3b](https://github.com/cellajs/cella/commit/7df4e3b85d327b4f194268d981afb98672790ef6))
* **docs:** operations tables get readable column widths, plain method and owner text, full-cell links ([#1303](https://github.com/cellajs/cella/issues/1303)) ([6122544](https://github.com/cellajs/cella/commit/612254400daceaf695f9ea3860c7d0cba1e28442))
* **skills:** two-tab driver signs in on any checkout, skills match the current code ([#1296](https://github.com/cellajs/cella/issues/1296)) ([bd06066](https://github.com/cellajs/cella/commit/bd060668b8821cb61538e96b799866735ffcb020))
* **test:** test cleanup empties requests, so a second run on the same database passes ([#1308](https://github.com/cellajs/cella/issues/1308)) ([e8ebaf6](https://github.com/cellajs/cella/commit/e8ebaf6427302a2cbb4e54904de5b490325612d8))
* **test:** test database reset keeps the dev database; summaries render inline ([#1300](https://github.com/cellajs/cella/issues/1300)) ([b0f7738](https://github.com/cellajs/cella/commit/b0f7738dfdeed7f57bdf044da4c52b3f4f2fbcab))
* **yjs:** relay sends the latest awareness state its rate limit held back ([#1301](https://github.com/cellajs/cella/issues/1301)) ([34889ae](https://github.com/cellajs/cella/commit/34889ae94110390bc534078064f9f8de5cdb7e66))


### 🔧 Small improvements

* **db:** invitations and requests no longer point at a token ([#1295](https://github.com/cellajs/cella/issues/1295)) ([9de6f13](https://github.com/cellajs/cella/commit/9de6f134855045266e8a8e324d7ec99b63e7f595))

## [0.15.0](https://github.com/cellajs/cella/compare/0.14.0...0.15.0) (2026-10-03)


### ⚠ BREAKING CHANGES

* **db:** user activity times move to actors, unused columns go ([#1292](https://github.com/cellajs/cella/issues/1292))
* **auth:** institutional sign-in through a federation, connections replace domains ([#1286](https://github.com/cellajs/cella/issues/1286))
* **auth:** sessions record the sign-in method, not the second factor ([#1283](https://github.com/cellajs/cella/issues/1283))
* **backend:** auth and database helpers move to queries and operations ([#1278](https://github.com/cellajs/cella/issues/1278))

### 🎉 New features

* accessibility statement, WCAG conformance audit and fixes ([#1281](https://github.com/cellajs/cella/issues/1281)) ([6659666](https://github.com/cellajs/cella/commit/6659666d0d5eb44fe979141404dbf25ea6278457))
* **auth:** institutional sign-in through a federation, connections replace domains ([#1286](https://github.com/cellajs/cella/issues/1286)) ([e4ae4ae](https://github.com/cellajs/cella/commit/e4ae4ae10d8f2adaa6166e31956ad1a9b64d2bc4))
* **auth:** sso role seam, recovery link for an address that has an account, federation logo ([#1290](https://github.com/cellajs/cella/issues/1290)) ([a7a1c70](https://github.com/cellajs/cella/commit/a7a1c709d929f0e22e20818d055a51c2d14f5261))
* **bench:** yjs-typing scenario, plus sse-fanout, cdc-poller and port fixes ([#1285](https://github.com/cellajs/cella/issues/1285)) ([271b4da](https://github.com/cellajs/cella/commit/271b4daab7d210b18b09fab9ba0690fd3f2a3bb5))
* **dev:** each git worktree runs its dev stack on ports of its own ([#1289](https://github.com/cellajs/cella/issues/1289)) ([b0ae7b0](https://github.com/cellajs/cella/commit/b0ae7b08002daf727ef1ac4602585afee077b640))
* **yjs:** description sync redesign, release 2: outside writes as updates ([#1279](https://github.com/cellajs/cella/issues/1279)) ([3e832d1](https://github.com/cellajs/cella/commit/3e832d18da234d5790eeaf36c255bc64ff1ed411))
* **yjs:** description sync redesign, release 3: offline and Yjs over HTTP ([#1282](https://github.com/cellajs/cella/issues/1282)) ([c169a62](https://github.com/cellajs/cella/commit/c169a62029a4f206faafb227c17d58281736665c))


### 🐞 Bug fixes

* **auth:** sessions record the sign-in method, not the second factor ([#1283](https://github.com/cellajs/cella/issues/1283)) ([af0b441](https://github.com/cellajs/cella/commit/af0b441a913034ded0a26ca761abae4695afcb8b))
* **auth:** sign-up keeps the family name ([#1288](https://github.com/cellajs/cella/issues/1288)) ([88cab89](https://github.com/cellajs/cella/commit/88cab893f59d98069c7a197f0f2ecbede971ad03))
* **blocknote:** raak's release 1 adoption findings ([#1276](https://github.com/cellajs/cella/issues/1276)) ([cc542df](https://github.com/cellajs/cella/commit/cc542dfad76ddd30714ef6f50adbd29d2cf4c129))
* **dev:** mcp, oauth and jobs workers wait for the api port, not their own ([#1291](https://github.com/cellajs/cella/issues/1291)) ([7bc78af](https://github.com/cellajs/cella/commit/7bc78af8b03e76a0408b7c8c27f08b1e6f104a72))
* docs and UI tuning ([#1280](https://github.com/cellajs/cella/issues/1280)) ([310e5a4](https://github.com/cellajs/cella/commit/310e5a48a6b09e4d6ec6154bcdd33c2bd3137b58))
* **infra:** status, Unlock and DB close handle what the outage left behind ([#1275](https://github.com/cellajs/cella/issues/1275)) ([aa6355b](https://github.com/cellajs/cella/commit/aa6355bd96095fdb58cc13f13004fefcb6396869))
* **sync:** act on raak's 2026-10-02 sync feedback ([#1273](https://github.com/cellajs/cella/issues/1273)) ([220026e](https://github.com/cellajs/cella/commit/220026e6cff9826d4b6caa5317bf6dc394a39461))
* **yjs:** relay appends notify once per document after commit, batched ([#1284](https://github.com/cellajs/cella/issues/1284)) ([cf9b8b1](https://github.com/cellajs/cella/commit/cf9b8b1dd3dba9faa63e9f3f37107fce592782ce))


### 🔧 Small improvements

* **backend:** auth and database helpers move to queries and operations ([#1278](https://github.com/cellajs/cella/issues/1278)) ([27bd9ed](https://github.com/cellajs/cella/commit/27bd9ed36e4fae9c5a3f4712c86294b8adcdd0ad))
* **db:** user activity times move to actors, unused columns go ([#1292](https://github.com/cellajs/cella/issues/1292)) ([6159972](https://github.com/cellajs/cella/commit/61599721f9cdc7f5fc790182a274e9b7267ca2e2))


### 🧹 Chores

* ui tuning ([#1294](https://github.com/cellajs/cella/issues/1294)) ([705ff97](https://github.com/cellajs/cella/commit/705ff97123e32d6b111f87c7b9396679151a5b91))


### 🧪 Tests

* **config:** template check skips the federations record and the sso strategy ([#1293](https://github.com/cellajs/cella/issues/1293)) ([ee7d50c](https://github.com/cellajs/cella/commit/ee7d50cc292152ba75f2ed3f0ceeae79dc8cc94e))

## [0.14.0](https://github.com/cellajs/cella/compare/0.13.0...0.14.0) (2026-10-02)


### ⚠ BREAKING CHANGES

* **auth:** token reads and writes move to tokens-queries ([#1268](https://github.com/cellajs/cella/issues/1268))
* **auth:** sessions move to their own folder, with queries and operations ([#1267](https://github.com/cellajs/cella/issues/1267))
* **auth:** step-up and devices move to queries and operations ([#1265](https://github.com/cellajs/cella/issues/1265))
* **migrations:** notes describe themselves and stay upstream ([#1261](https://github.com/cellajs/cella/issues/1261))

### 🎉 New features

* **blocknote:** description sync redesign, release 1 ([#1260](https://github.com/cellajs/cella/issues/1260)) ([716254f](https://github.com/cellajs/cella/commit/716254f70fb2cac702d92ce218024a760290dffc))


### 🐞 Bug fixes

* **infra:** a deploy clears pointers a failed deploy left before it plans the stack ([#1266](https://github.com/cellajs/cella/issues/1266)) ([012b75b](https://github.com/cellajs/cella/commit/012b75b6983e0f554aeeb558c9f47fc7a10b2d91))
* **infra:** single-VM deploys keep the old VM through the health gate, and hung boots report themselves ([#1264](https://github.com/cellajs/cella/issues/1264)) ([3358022](https://github.com/cellajs/cella/commit/335802274b795b44dd66c1776a028938d2383c71))
* release PR checks wait for the edit's activity and preview live generations only ([#1269](https://github.com/cellajs/cella/issues/1269)) ([d5c7213](https://github.com/cellajs/cella/commit/d5c721318197645fd392f7843f303f20e01dd77e))
* **yjs:** echo awareness to its sender so a lone editor stays connected ([#1258](https://github.com/cellajs/cella/issues/1258)) ([bdb66b2](https://github.com/cellajs/cella/commit/bdb66b21e979c28a4c2861046f9c84a05a7ae6e9))


### 🔧 Small improvements

* **auth:** sessions move to their own folder, with queries and operations ([#1267](https://github.com/cellajs/cella/issues/1267)) ([216933f](https://github.com/cellajs/cella/commit/216933f1ce6d2404de652ede081079929f475fc8))
* **auth:** step-up and devices move to queries and operations ([#1265](https://github.com/cellajs/cella/issues/1265)) ([2b06b3e](https://github.com/cellajs/cella/commit/2b06b3ec5342647ffb2593bb727147184c37454b))
* **auth:** token reads and writes move to tokens-queries ([#1268](https://github.com/cellajs/cella/issues/1268)) ([f36f852](https://github.com/cellajs/cella/commit/f36f852f8c25d9529ea9adfe07524a488053b711))
* **migrations:** notes describe themselves and stay upstream ([#1261](https://github.com/cellajs/cella/issues/1261)) ([6249c8a](https://github.com/cellajs/cella/commit/6249c8a0d7b11beda6c88ef99780bcfcb475ee86))


### 🧹 Chores

* **deps:** update dependencies, pin typescript to 6.0.3 ([#1263](https://github.com/cellajs/cella/issues/1263)) ([d84e7e1](https://github.com/cellajs/cella/commit/d84e7e13fe862a8ed03d14f08a8207ff0f3958c1))


### 🧪 Tests

* **frontend:** pin how descriptions move between the editor and the cache ([#1259](https://github.com/cellajs/cella/issues/1259)) ([0a5924d](https://github.com/cellajs/cella/commit/0a5924d2adefc4f2101eaa05fe5c9a353727584e))

## [0.13.0](https://github.com/cellajs/cella/compare/0.12.2...0.13.0) (2026-10-02)


### ⚠ BREAKING CHANGES

* **auth:** second factors move to queries and operations ([#1253](https://github.com/cellajs/cella/issues/1253))
* **backend:** database helpers move into query files ([#1251](https://github.com/cellajs/cella/issues/1251))

### 🎉 New features

* **ui:** toasts render through base ui toast and sonner is removed ([#1215](https://github.com/cellajs/cella/issues/1215)) ([440d2ad](https://github.com/cellajs/cella/commit/440d2addc48657ccd605bd05fcaf3a00c40b8828))


### 🐞 Bug fixes

* a taken slug no longer reports the organization limit, plus dense-line cleanups ([#1228](https://github.com/cellajs/cella/issues/1228)) ([cd1c98c](https://github.com/cellajs/cella/commit/cd1c98c6c18ad70795b6e58bce8e27a37f556958))
* **auth:** rate limits count an IP or address under a pseudonym ([#1209](https://github.com/cellajs/cella/issues/1209)) ([b3eacc3](https://github.com/cellajs/cella/commit/b3eacc3ee079ecff7c7e2adc5c8e89ba6c30baaa))
* **auth:** refusals on browser navigations redirect to the error page ([#1207](https://github.com/cellajs/cella/issues/1207)) ([0b962ee](https://github.com/cellajs/cella/commit/0b962eeeb5a91d31c31c6bbe28adda59cdf949ca))
* **bench:** clean up seeds through the primary key and keep the cdc slot ([#1212](https://github.com/cellajs/cella/issues/1212)) ([3ef0c71](https://github.com/cellajs/cella/commit/3ef0c71fc94d454ec35ea67f812508434ae6c422))
* **blocknote:** checklist shortcuts create the app's checklist block ([#1227](https://github.com/cellajs/cella/issues/1227)) ([8cd9986](https://github.com/cellajs/cella/commit/8cd9986b4a7b359821e01cc09ffbfc3889f796bc))
* **frontend:** api keys card no longer hijacks its settings section scroll ([#1257](https://github.com/cellajs/cella/issues/1257)) ([3022b75](https://github.com/cellajs/cella/commit/3022b75c23fd802e40c6cc7859b631be64472481))
* **frontend:** css fixes ([#1248](https://github.com/cellajs/cella/issues/1248)) ([6e224e0](https://github.com/cellajs/cella/commit/6e224e0b801a7d07a3dd1c88bf734960ce81d5c6))
* one write per mention edit, comment emails, filter-aware list refetch and test db lock ([#1225](https://github.com/cellajs/cella/issues/1225)) ([59d163e](https://github.com/cellajs/cella/commit/59d163e33531075514e5f82cae14c5a7f3c44210))
* scaffold config template, tunnel script and sheet close order ([#1211](https://github.com/cellajs/cella/issues/1211)) ([f3f9b58](https://github.com/cellajs/cella/commit/f3f9b5829e46bc93d02063a9a2a253052a228150))
* **sync:** act on projectcampus's 2026-10-01 sync feedback ([#1252](https://github.com/cellajs/cella/issues/1252)) ([ced4c7d](https://github.com/cellajs/cella/commit/ced4c7d798289bd79c4d60f8b51dac702842d6dc))
* **sync:** act on raak's 2026-09-30 sync feedback ([#1210](https://github.com/cellajs/cella/issues/1210)) ([48c9440](https://github.com/cellajs/cella/commit/48c94407ed190b405cb3b6019ecafafd9a329b59))
* **test:** restore coverage in the root vitest run ([#1216](https://github.com/cellajs/cella/issues/1216)) ([205bab6](https://github.com/cellajs/cella/commit/205bab62819bdcddd7f45595e3ace231d2faa821))
* tier 2 follow-ups and app sync feedback (tenants table, table export, notifications, dev:single mcp) ([#1224](https://github.com/cellajs/cella/issues/1224)) ([622e0ad](https://github.com/cellajs/cella/commit/622e0ade5762a888b3d13d835f2bacb6cf8567fc))
* **ui:** alignment follow-ups for kit boundary, atoms, overlay exits, row confirm and hover card ([#1239](https://github.com/cellajs/cella/issues/1239)) ([dd10bb3](https://github.com/cellajs/cella/commit/dd10bb3fdaa31196b1c6f29d3f8337a7d201cecd))
* **ui:** base ui wiring bugs found in the shadcn alignment audit ([#1230](https://github.com/cellajs/cella/issues/1230)) ([dac8ba9](https://github.com/cellajs/cella/commit/dac8ba917c9426f505c4fcf43808950d502c3376))


### 🔧 Small improvements

* **auth:** guard caches without broadcast, memberships versioned ([#1242](https://github.com/cellajs/cella/issues/1242)) ([4402741](https://github.com/cellajs/cella/commit/4402741a7b509d95276de7e6e333209d848f6da0))
* **auth:** parse the device from the User-Agent without ua-parser-js ([#1255](https://github.com/cellajs/cella/issues/1255)) ([3eaa9b5](https://github.com/cellajs/cella/commit/3eaa9b54b8e68c13aa71e76dcb94c4f70146df75))
* **auth:** second factors move to queries and operations ([#1253](https://github.com/cellajs/cella/issues/1253)) ([7b90881](https://github.com/cellajs/cella/commit/7b90881aa635bdd5177b94b8df56e806b5f1650a))
* **backend:** database helpers move into query files ([#1251](https://github.com/cellajs/cella/issues/1251)) ([adc4c11](https://github.com/cellajs/cella/commit/adc4c110cf4035762ec89004e2978506a4ca52f3))
* **blocknote:** title documents as a template, not enforced ([#1222](https://github.com/cellajs/cella/issues/1222)) ([991458e](https://github.com/cellajs/cella/commit/991458e47060406a8c8fa7074549017263917182))
* **docs:** smoother mobile docs sidebar, scrolling and navigation ([#1241](https://github.com/cellajs/cella/issues/1241)) ([4bd8a42](https://github.com/cellajs/cella/commit/4bd8a42acfe5fec6396997d0a3b73d851cb312ce))
* **emails:** one layout and one message body for every template ([#1223](https://github.com/cellajs/cella/issues/1223)) ([eba8255](https://github.com/cellajs/cella/commit/eba8255825244bae8b9ac752ca0f945ad59dd9f5))
* **errors:** one request id in error bodies, headers and logs ([#1243](https://github.com/cellajs/cella/issues/1243)) ([9e71aa6](https://github.com/cellajs/cella/commit/9e71aa6ebc2092d4967a29596104c6da48d274b0))
* **frontend:** enable the React Compiler ([#1247](https://github.com/cellajs/cella/issues/1247)) ([f2c2a75](https://github.com/cellajs/cella/commit/f2c2a75613a5bc52941a25b59215ed46caaa2568))
* **frontend:** narrower subscriptions, data-grid hot paths and compositor-only animations ([#1246](https://github.com/cellajs/cella/issues/1246)) ([2fb4512](https://github.com/cellajs/cella/commit/2fb4512b5b6645a6cb217997a92825e70e6a92a4))
* **guards:** drop crossTenantGuard and noImpersonationGuard ([#1250](https://github.com/cellajs/cella/issues/1250)) ([64b00aa](https://github.com/cellajs/cella/commit/64b00aa189e04e514ba1702e44170dcba12bad55))
* **routes:** config switches leave xGuard as xEnabledBy ([#1256](https://github.com/cellajs/cella/issues/1256)) ([69d1350](https://github.com/cellajs/cella/commit/69d13501e539e214071933e50c5a122df5dd2f15))
* **routes:** gates in xGuard, xTool runs the route handler, revokeSessions ([#1226](https://github.com/cellajs/cella/issues/1226)) ([5c0cb0a](https://github.com/cellajs/cella/commit/5c0cb0aa7996e98f8943ba5e11e3806e6583e957))
* **sdk:** one schema resolver, docs types owned by the sdk, config factory ([#1217](https://github.com/cellajs/cella/issues/1217)) ([db6dfdb](https://github.com/cellajs/cella/commit/db6dfdb9150a657110e1f209c3eb241e2be13bea))
* sheet exits, status panel, oauth sign-up mail and dependency bumps ([#1240](https://github.com/cellajs/cella/issues/1240)) ([34f8654](https://github.com/cellajs/cella/commit/34f8654b9123294788c9e76a8e30eb731470da37))
* **style:** one style command over one finding shape ([#1220](https://github.com/cellajs/cella/issues/1220)) ([a81e335](https://github.com/cellajs/cella/commit/a81e3353ba1051ef25cc9fc8aad59882a26e239d))
* **tenants:** fold the held organization into Tenant ([#1244](https://github.com/cellajs/cella/issues/1244)) ([588b5e1](https://github.com/cellajs/cella/commit/588b5e1656aa55348aaf91248839cfe4ee166011))
* **test:** run backend tests in parallel on per-worker databases ([#1237](https://github.com/cellajs/cella/issues/1237)) ([d695224](https://github.com/cellajs/cella/commit/d6952245c5558009fb18894bcdb946ffd560f710))
* tier 2 loc reduction with route helpers, shared table pieces and one prose engine ([#1218](https://github.com/cellajs/cella/issues/1218)) ([fc4c737](https://github.com/cellajs/cella/commit/fc4c7379081c4f835a539ea1b3b4fa0f52d6c009))
* **ui:** build render props on base ui useRender and remove Slot ([#1233](https://github.com/cellajs/cella/issues/1233)) ([619f79b](https://github.com/cellajs/cella/commit/619f79b1261cb2f0b2e557067120c8a747112d81))


### 📖 Documentation

* **openapi:** one shape for every named schema ([#1249](https://github.com/cellajs/cella/issues/1249)) ([97a307c](https://github.com/cellajs/cella/commit/97a307c23956cd0037da5c9ae294b690845e73cc))


### 🏗️ Build & deps

* run storybook tests on the release pr only ([#1221](https://github.com/cellajs/cella/issues/1221)) ([f9bef0f](https://github.com/cellajs/cella/commit/f9bef0f343449f8b635f7b23d08e761b843fdfcf))


### 🧹 Chores

* **deps:** service dependencies are what the bundle loads from disk ([#1254](https://github.com/cellajs/cella/issues/1254)) ([fc2a4ac](https://github.com/cellajs/cella/commit/fc2a4acaf0b794781e7b71bc2fa82d15d6a0707a))
* general improvements ([#1245](https://github.com/cellajs/cella/issues/1245)) ([d5f44e7](https://github.com/cellajs/cella/commit/d5f44e77880ae6634544ea3478d09d2d03c27200))
* remove dead backend code (activities list API, cache metrics, sync meters) ([#1214](https://github.com/cellajs/cella/issues/1214)) ([5ee8c73](https://github.com/cellajs/cella/commit/5ee8c7362b5fa865b36130c0b96b78e8b72d4223))
* remove dead frontend files, unused ui components and dead shared exports ([#1213](https://github.com/cellajs/cella/issues/1213)) ([1059629](https://github.com/cellajs/cella/commit/10596291ffaa9a21e1389f3a8f01552e99eb35c8))
* remove unused report scripts and the custom node loader ([#1219](https://github.com/cellajs/cella/issues/1219)) ([bfead59](https://github.com/cellajs/cella/commit/bfead59035467c3cca9cfa2298f31c1ffe1fc4bc))
* **ui:** let upstream shadcn base ui classes port unchanged ([#1232](https://github.com/cellajs/cella/issues/1232)) ([03a9d50](https://github.com/cellajs/cella/commit/03a9d505a100ed9adfbfed2a4b77f0f674130d75))


### 🎨 Styles

* line width 150 with shallow objects collapsed ([#1229](https://github.com/cellajs/cella/issues/1229)) ([25d1833](https://github.com/cellajs/cella/commit/25d183326355a1de182eb15c775b61833d1f681d))
* readability fixes for lines the 150 reformat made long ([#1231](https://github.com/cellajs/cella/issues/1231)) ([fe807b2](https://github.com/cellajs/cella/commit/fe807b238b827fa8f7cf7aaf7b453e19afdfda89))

## [0.12.2](https://github.com/cellajs/cella/compare/0.12.1...0.12.2) (2026-09-29)


### 🐞 Bug fixes

* **docker:** the service images build and boot again ([#1205](https://github.com/cellajs/cella/issues/1205)) ([0ecd0c0](https://github.com/cellajs/cella/commit/0ecd0c06aa03b1935420cd193351ed3369f275aa))

## [0.12.1](https://github.com/cellajs/cella/compare/0.12.0...0.12.1) (2026-09-29)


### 🐞 Bug fixes

* security and test improvements ([#1202](https://github.com/cellajs/cella/issues/1202)) ([2ef5083](https://github.com/cellajs/cella/commit/2ef5083bebd71b0888be0a6fcf5c1fd56934154b))

## [0.12.0](https://github.com/cellajs/cella/compare/0.11.1...0.12.0) (2026-09-25)


### ⚠ BREAKING CHANGES

* **auth:** sessions are revoked, not deleted ([#1194](https://github.com/cellajs/cella/issues/1194))

### 🎉 New features

* **auth:** sessions are revoked, not deleted ([#1194](https://github.com/cellajs/cella/issues/1194)) ([f4493c6](https://github.com/cellajs/cella/commit/f4493c6810963a543160c5afdc5052d70fadeb06))
* **infra:** harden the operator CLI and deploy pipeline after the 0.11.1 incident ([#1195](https://github.com/cellajs/cella/issues/1195)) ([0f57bc7](https://github.com/cellajs/cella/commit/0f57bc7e575bc29a483386fe45c0ff9761b78637))
* **infra:** preflight prints the old and new value of a pending IAM rule change ([#1197](https://github.com/cellajs/cella/issues/1197)) ([9c47d25](https://github.com/cellajs/cella/commit/9c47d25790b07d7329993021e9b4f1b14e673a7c))


### 🐞 Bug fixes

* **infra:** apply verifies before it revokes the key it minted ([#1200](https://github.com/cellajs/cella/issues/1200)) ([a5562ca](https://github.com/cellajs/cella/commit/a5562ca4db9de6499506fa68a1485d26cd19e72c))
* **sync:** act on raak's 2026-09-24 sync feedback ([#1201](https://github.com/cellajs/cella/issues/1201)) ([892b0f9](https://github.com/cellajs/cella/commit/892b0f96d8e7f5415e648eb089148378d8c264a4))


### 🧹 Chores

* **deps:** update dependencies, move to blocknote 0.55 portal element ([#1199](https://github.com/cellajs/cella/issues/1199)) ([fae0eed](https://github.com/cellajs/cella/commit/fae0eed3bc8ced5ad464048e1f81ada1e7b11e86))
* **infra:** the Pulumi CLI follows the @pulumi/pulumi SDK version ([#1198](https://github.com/cellajs/cella/issues/1198)) ([53d300f](https://github.com/cellajs/cella/commit/53d300f6db20dd25a2559cccf99cb42b74032423))

## [0.11.1](https://github.com/cellajs/cella/compare/0.11.0...0.11.1) (2026-09-23)


### 🐞 Bug fixes

* **deploy:** install pnpm from npm, node 26 images no longer ship corepack ([#1192](https://github.com/cellajs/cella/issues/1192)) ([36b1f5a](https://github.com/cellajs/cella/commit/36b1f5a386803597937db70e92631a9c7171c8b2))

## [0.11.0](https://github.com/cellajs/cella/compare/0.10.4...0.11.0) (2026-09-23)


### ⚠ BREAKING CHANGES

* **auth:** principal becomes actor ([#1187](https://github.com/cellajs/cella/issues/1187))

### 🎉 New features

* **activities:** track service accounts, API keys and OAuth clients; redact secret columns in CDC ([#1184](https://github.com/cellajs/cella/issues/1184)) ([c80ac5e](https://github.com/cellajs/cella/commit/c80ac5ec1c65783ecb0931562aef77d3963392ee))
* **auth:** new sign-in notice, built on a devices table ([#1171](https://github.com/cellajs/cella/issues/1171)) ([6cf3304](https://github.com/cellajs/cella/commit/6cf3304f01c3116c5378d79126adf09592b3d3bd))
* **auth:** principals, service accounts, authorization server and MCP (Phases A, B, D, E) ([#1179](https://github.com/cellajs/cella/issues/1179)) ([e163bcf](https://github.com/cellajs/cella/commit/e163bcfac0926e3c26b78e586d15cff7824d3220))
* geoip databases refresh from the public bucket, not the image ([#1185](https://github.com/cellajs/cella/issues/1185)) ([58b3af7](https://github.com/cellajs/cella/commit/58b3af777738ca85fffda39864ef25bf073ed461))
* **me:** sessions list flags sessions from a new browser ([#1174](https://github.com/cellajs/cella/issues/1174)) ([db2888c](https://github.com/cellajs/cella/commit/db2888c094c687b1bd883a85c8bf10cee8cdf389))


### 🐞 Bug fixes

* **cdc:** held acknowledgment is sent when the WebSocket returns ([#1173](https://github.com/cellajs/cella/issues/1173)) ([d6bad75](https://github.com/cellajs/cella/commit/d6bad75b87346ad4847e224f144f8f00b1509692))
* **cdc:** idle worker confirms the keepalive position; seed lines carry durations ([#1169](https://github.com/cellajs/cella/issues/1169)) ([6a4c536](https://github.com/cellajs/cella/commit/6a4c53665a8ac3085ebe6cf1d5bf1f7ac91dcc1d))
* **tests:** read attachment provenance as admin in the mcp tests ([#1191](https://github.com/cellajs/cella/issues/1191)) ([d3efc97](https://github.com/cellajs/cella/commit/d3efc973f017797e10a3276eec6cd3d1f66049b3))
* **tests:** seed actor rows before raw user inserts ([#1189](https://github.com/cellajs/cella/issues/1189)) ([37b4fd9](https://github.com/cellajs/cella/commit/37b4fd991249b74a258e98a14a479fc25ac92760))


### 🔧 Small improvements

* **auth:** devices keeps only what is read ([#1176](https://github.com/cellajs/cella/issues/1176)) ([803bfeb](https://github.com/cellajs/cella/commit/803bfeb964a1240a97b07b0d718df913a2ce0a81))
* **auth:** identities are keyed on (kind, issuer, subject) ([#1172](https://github.com/cellajs/cella/issues/1172)) ([b075179](https://github.com/cellajs/cella/commit/b0751794a2df6018487973fc3400303e8ec4321d))
* **auth:** principal becomes actor ([#1187](https://github.com/cellajs/cella/issues/1187)) ([749952d](https://github.com/cellajs/cella/commit/749952d2a2ce069589b957e10cabdda2a2d703fb))
* **auth:** round 3 renames: MissingAncestorError, allowUnregisteredClients, MCP_URL ([#1183](https://github.com/cellajs/cella/issues/1183)) ([4b12e59](https://github.com/cellajs/cella/commit/4b12e599a605e0e5f692e943edb52a69eb85972d))
* **data-grid:** adopt upstream beta.60 signals ([#1181](https://github.com/cellajs/cella/issues/1181)) ([4bd3d5d](https://github.com/cellajs/cella/commit/4bd3d5daf0bf50b1675f012411a1ccb39e719cfb))
* **db:** one secret-column registry feeds response schemas, log redaction and the CDC row image ([#1186](https://github.com/cellajs/cella/issues/1186)) ([a3282d9](https://github.com/cellajs/cella/commit/a3282d9192e804e8cbd0017254705258a72aeec7))
* **db:** partition retention via maintain_partitions() and pg_cron, drop pg_partman ([#1188](https://github.com/cellajs/cella/issues/1188)) ([e10f768](https://github.com/cellajs/cella/commit/e10f768e6a81fd99278717e3f9162f248ad0b558))


### 📖 Documentation

* interoperability page, OAuth and MCP worker pages, naming round 2 ([#1182](https://github.com/cellajs/cella/issues/1182)) ([c9c98fe](https://github.com/cellajs/cella/commit/c9c98fe066d4baaf6853e1a756d39c4768e1e5e2))


### 🧹 Chores

* **deps:** move to Node.js 26 and update dependencies ([#1175](https://github.com/cellajs/cella/issues/1175)) ([dc0a018](https://github.com/cellajs/cella/commit/dc0a018f31393d43331c38c7f149e6f87cd79f16))
* **deps:** replace thinly used packages, drop unused ones ([#1190](https://github.com/cellajs/cella/issues/1190)) ([eeada89](https://github.com/cellajs/cella/commit/eeada89b8634c300508099a93bc20e82bf9b3129))
* **template:** no product name in identifiers and wire strings ([#1180](https://github.com/cellajs/cella/issues/1180)) ([23970b7](https://github.com/cellajs/cella/commit/23970b70e64a4df110240a6ce11b37ca4ac395ad))

## [0.10.4](https://github.com/cellajs/cella/compare/0.10.3...0.10.4) (2026-09-18)


### 🎉 New features

* **auth:** accept invitations as the signed-in account ([#1166](https://github.com/cellajs/cella/issues/1166)) ([52e7e22](https://github.com/cellajs/cella/commit/52e7e22bad7137d5b037df2835655c8f1dce89f4))
* **frontend:** tab bar keeps the stuck avatar and title clear of the tabs ([#1163](https://github.com/cellajs/cella/issues/1163)) ([10b68fc](https://github.com/cellajs/cella/commit/10b68fc6bc8f3633cc50cb7aab43bdc3887afa9e))
* **onboarding:** invited users answer their invitations instead of creating an organization ([#1168](https://github.com/cellajs/cella/issues/1168)) ([57cbe9b](https://github.com/cellajs/cella/commit/57cbe9b912a2047ed24c3da742c1c27e90a03f29))


### 🐞 Bug fixes

* **auth:** sign-out ends what outlives the page: other tabs, push, the server stream ([#1165](https://github.com/cellajs/cella/issues/1165)) ([19fb4c7](https://github.com/cellajs/cella/commit/19fb4c7ad765664834c91ca0d3c78988dfb49998))
* **infra:** preview always simulates apply; privileged runs use the standing key for state ([#1160](https://github.com/cellajs/cella/issues/1160)) ([aeae98d](https://github.com/cellajs/cella/commit/aeae98d8b3e02b9f9368831b5e4250dc28f55959))


### 🔧 Small improvements

* **config:** URL family is the single source for services publicUrl ([#1164](https://github.com/cellajs/cella/issues/1164)) ([f4c3607](https://github.com/cellajs/cella/commit/f4c360723a422bf7680fcfc494e16ae3894b7cd9))


### 🧹 Chores

* **deps:** update dependencies, keep typescript on 6 ([#1162](https://github.com/cellajs/cella/issues/1162)) ([4200f46](https://github.com/cellajs/cella/commit/4200f460ba464802330d0ebe2a3274018d16fd9a))

## [0.10.3](https://github.com/cellajs/cella/compare/0.10.2...0.10.3) (2026-09-17)


### 🎉 New features

* **infra:** derive VM IAM principals and policies from the service registry ([#1158](https://github.com/cellajs/cella/issues/1158)) ([6f8e694](https://github.com/cellajs/cella/commit/6f8e694022c67f0a696a05ae5cd30a266cf5c8c3))


### 🐞 Bug fixes

* **infra:** preview simulates an operator run and resolves the organization id like apply ([#1159](https://github.com/cellajs/cella/issues/1159)) ([0d4fad1](https://github.com/cellajs/cella/commit/0d4fad1a2a9220083e413c7398d99c5681899a3c))
* **infra:** reconcile VM IAM policy rules on a privileged up ([#1156](https://github.com/cellajs/cella/issues/1156)) ([cfcaf57](https://github.com/cellajs/cella/commit/cfcaf5797be547e1b14ad025718f6f3470836788))

## [0.10.2](https://github.com/cellajs/cella/compare/0.10.1...0.10.2) (2026-09-09)


### 🎉 New features

* attachment and yjs refactoring ([#1146](https://github.com/cellajs/cella/issues/1146)) ([4e83dfe](https://github.com/cellajs/cella/commit/4e83dfe8863b22fed6a9aa62cca42768f3e8c910))


### 🐞 Bug fixes

* **attachment:** dialog image fits between the chrome, one zoom clamp for wheel, pinch and buttons ([#1153](https://github.com/cellajs/cella/issues/1153)) ([a826b1f](https://github.com/cellajs/cella/commit/a826b1f6222b70def29d7ccfc1b603f9a6e1c86d))
* **attachments:** description edits survive stale clocks, emptied documents and sheet dismissal; keywords derived on update ([#1152](https://github.com/cellajs/cella/issues/1152)) ([8870467](https://github.com/cellajs/cella/commit/88704673fc1777cdabda6bae40c97646d6c94b54))
* **sync:** act on app sync feedback: marker-aware vocabulary gate, route tree script, portable mention fixture ([#1150](https://github.com/cellajs/cella/issues/1150)) ([45923f2](https://github.com/cellajs/cella/commit/45923f2c259d439c01064c118587da791a756fa9))
* **test:** exclude the storybook browser project from root vitest runs ([#1155](https://github.com/cellajs/cella/issues/1155)) ([b682f78](https://github.com/cellajs/cella/commit/b682f780523d1c7db478d57b895923c6258c839c))


### 🧹 Chores

* update dependencies ([#1154](https://github.com/cellajs/cella/issues/1154)) ([17d7838](https://github.com/cellajs/cella/commit/17d7838ab046a5bbe7dad69720ac484c6cdfeb10))

## [0.10.1](https://github.com/cellajs/cella/compare/0.10.0...0.10.1) (2026-09-04)


### 🎉 New features

* **account:** email digest label, spacing, radio group with help popover ([#1145](https://github.com/cellajs/cella/issues/1145)) ([b1504fd](https://github.com/cellajs/cella/commit/b1504fd187e8ae7f0b60b0145c7ce661a77ff6c1))
* **attachments:** description cell edits like other cells; mention names in flattened text ([#1141](https://github.com/cellajs/cella/issues/1141)) ([1e743fb](https://github.com/cellajs/cella/commit/1e743fba8c04604c3f6698eb2f01c1620be65272))
* **nav:** notifications sheet tuning, drop home nav button, shared nav sheet frame ([#1142](https://github.com/cellajs/cella/issues/1142)) ([d2cd3ee](https://github.com/cellajs/cella/commit/d2cd3eeccc88d4409d17d6112786c7545e54d781))
* **rls:** parity run, explicit request scope, per-tenant Yjs sweep, verified catalog, lazy admin credential ([#1137](https://github.com/cellajs/cella/issues/1137)) ([34d6d7a](https://github.com/cellajs/cella/commit/34d6d7ad72bce3c7d6510547865a4aee14f59c70))
* **ui:** UI/UX improvements: attachment dialog description, nav loader, search polish ([#1149](https://github.com/cellajs/cella/issues/1149)) ([51c5921](https://github.com/cellajs/cella/commit/51c5921f87d3298d5510e375edbf51a397768c50))


### 🐞 Bug fixes

* **account:** drop bare id on notifications card that broke scroll spy ([#1144](https://github.com/cellajs/cella/issues/1144)) ([285d654](https://github.com/cellajs/cella/commit/285d6541fca0058d96293d6ed66143bf2bf071a6))
* **form:** slug field ring resets on every value change and ignores stale checks ([#1148](https://github.com/cellajs/cella/issues/1148)) ([80b645c](https://github.com/cellajs/cella/commit/80b645c61e1bdf536bdc2597f9d04222ff3ed6e4))
* **marketing:** mobile drawer says About, not Home ([#1143](https://github.com/cellajs/cella/issues/1143)) ([d98c19e](https://github.com/cellajs/cella/commit/d98c19e741205aa994083b803ab896dd1a77aaf7))
* **mobile:** docs render-mode labels, dialog overflow, breakpoint flip, floating nav inset ([#1139](https://github.com/cellajs/cella/issues/1139)) ([245efe2](https://github.com/cellajs/cella/commit/245efe297ef9bd13681ee3e00d7a17d0e571e4fc))
* **rls:** owner bypass replaces BYPASSRLS, smoke warn tier, status components check ([#1140](https://github.com/cellajs/cella/issues/1140)) ([972d8b6](https://github.com/cellajs/cella/commit/972d8b65d81a6597a128a2cfe2ed7f1972b9be17))


### 🔧 Small improvements

* **table:** drop dead sticky wiring from table filter bars ([#1147](https://github.com/cellajs/cella/issues/1147)) ([9cfd566](https://github.com/cellajs/cella/commit/9cfd5662368037d780ca83b90589d329d763815f))

## [0.10.0](https://github.com/cellajs/cella/compare/0.9.8...0.10.0) (2026-09-04)


### ⚠ BREAKING CHANGES

* **permissions:** per-channel elevatedGrants and explicit rootRoles ([#1107](https://github.com/cellajs/cella/issues/1107))

### 🎉 New features

* **attachment:** channel placement seam with an org-homed default ([#1108](https://github.com/cellajs/cella/issues/1108)) ([35d78f1](https://github.com/cellajs/cella/commit/35d78f146aa1e16d7d6d53cd00f0355f22faa0ba))
* **memberships:** per-member insight counts and recent-activity default sort ([#1109](https://github.com/cellajs/cella/issues/1109)) ([40fed1b](https://github.com/cellajs/cella/commit/40fed1b6cfc1df5f3797141b9fcbf63934a09c28))
* **notifications:** inbox, mentions and email digest module ([#1113](https://github.com/cellajs/cella/issues/1113)) ([35057de](https://github.com/cellajs/cella/commit/35057deb3843f5b8c1c9131ea622b9ec92038079))
* **notifications:** table-derived sources, attachment mentions, /n deep links ([#1131](https://github.com/cellajs/cella/issues/1131)) ([377784e](https://github.com/cellajs/cella/commit/377784ef522b51d65ddd85f7a56b9ca744ce6bb5))
* **push:** Web Push for notifications (infra, delivery, periodicsync retirement) ([#1116](https://github.com/cellajs/cella/issues/1116)) ([91af054](https://github.com/cellajs/cella/commit/91af054df0754a131dccde5c536570f75f9a01c0))
* **seen:** app badge counts unread notifications ([#1114](https://github.com/cellajs/cella/issues/1114)) ([5915906](https://github.com/cellajs/cella/commit/5915906ea61404a38619b62339a3dd7193e12a38))
* **ui:** spotlighter page-dim overlay primitive ([#1112](https://github.com/cellajs/cella/issues/1112)) ([25568b5](https://github.com/cellajs/cella/commit/25568b575c6e3a6e18cd396a526339c2d214446b))


### 🐞 Bug fixes

* address the code findings from the docs bottom-up review ([#1134](https://github.com/cellajs/cella/issues/1134)) ([62397b9](https://github.com/cellajs/cella/commit/62397b90153ffebbc51173b0c23dc80f8a937d21))
* **docs:** let a newer commit overtake the frontmatter updatedAt stamp ([#1135](https://github.com/cellajs/cella/issues/1135)) ([acb1a45](https://github.com/cellajs/cella/commit/acb1a45365ca5a747b87e3a86f7518be7b131173))
* **frontend:** compile an app's root-level CHANGELOG.md in MDX, build the frontend in PR CI ([#1128](https://github.com/cellajs/cella/issues/1128)) ([f926cc2](https://github.com/cellajs/cella/commit/f926cc2695a6588fd0ccdbedc7b9fa8c0c534fa8))
* **query:** make revalidateIfStale reach ensureQueryData, retire two stale TODOs ([#1123](https://github.com/cellajs/cella/issues/1123)) ([ba3f346](https://github.com/cellajs/cella/commit/ba3f3465d80dbdfc29c3f4668457440501b741b8))
* **seeds:** batch organization member inserts, seed admin as org admin on live memberships ([#1125](https://github.com/cellajs/cella/issues/1125)) ([1d7f8f8](https://github.com/cellajs/cella/commit/1d7f8f8d67c369517d486d0cc4a5149a1553a655))


### 🔧 Small improvements

* adopt projectcampus tunings sweep (UI, drafts, sync, seen) ([#1105](https://github.com/cellajs/cella/issues/1105)) ([f132504](https://github.com/cellajs/cella/commit/f1325046cd5c16636be3e759deac8836ceb96715))
* **attachments:** hierarchy-derived placement seam, config subpath export ([#1122](https://github.com/cellajs/cella/issues/1122)) ([dfc473b](https://github.com/cellajs/cella/commit/dfc473b674262933f028c962a8958366edc0124b))
* **blocknote:** static document pipeline with first-pass HTML cache ([#1110](https://github.com/cellajs/cella/issues/1110)) ([2f093aa](https://github.com/cellajs/cella/commit/2f093aa02411d2bbc7d58dc616db087152af9d5d))
* fork drift convergence (role vocabulary, placement seam v2, generic adoptions, ignored brand files) ([#1121](https://github.com/cellajs/cella/issues/1121)) ([3d8be71](https://github.com/cellajs/cella/commit/3d8be713ba3f31790f69e7255e07afa72ff4c062))
* **hierarchy:** organization is the spine, explicit request scope in entity validation ([#1136](https://github.com/cellajs/cella/issues/1136)) ([3dd0b90](https://github.com/cellajs/cella/commit/3dd0b908cce16f37ef2ae483cb518e1068495a23))
* **infra:** resolve the admin IAM app by name, drop its env vars ([#1119](https://github.com/cellajs/cella/issues/1119)) ([33ed326](https://github.com/cellajs/cella/commit/33ed326b3f3007ffd90bbc2cdad29e189af1ed8f))
* **memberships:** generalize JoinedButton for reuse beyond the org header ([#1104](https://github.com/cellajs/cella/issues/1104)) ([e6ad215](https://github.com/cellajs/cella/commit/e6ad2155a0a97a0eb938d02c597d016047a17c4f))
* **memberships:** members-config seam, hierarchy-aware test seeds from fork drift ([#1124](https://github.com/cellajs/cella/issues/1124)) ([18aa3d7](https://github.com/cellajs/cella/commit/18aa3d77b5a8fc0aa80d72d5ff91a77537f82811))
* **permissions:** per-channel elevatedGrants and explicit rootRoles ([#1107](https://github.com/cellajs/cella/issues/1107)) ([686289a](https://github.com/cellajs/cella/commit/686289a62e41c2296f0442903cda6a507c538a4c))
* **seams:** consolidate fork seams (derived memberships, module routes, product tables, app schemas, profile slot) ([#1126](https://github.com/cellajs/cella/issues/1126)) ([5d3f50c](https://github.com/cellajs/cella/commit/5d3f50cca8cf5a4d81c037483a9652c3c9240f09))
* **sync:** generic channel-path resolver, drop register-channel-paths seam ([#1120](https://github.com/cellajs/cella/issues/1120)) ([2e2b825](https://github.com/cellajs/cella/commit/2e2b8253a59a6f08db2e2a2372215731ce306a65))


### 📖 Documentation

* bottom-up review of every /docs-imported doc against the code ([#1132](https://github.com/cellajs/cella/issues/1132)) ([c3e8363](https://github.com/cellajs/cella/commit/c3e83631a35d8872fe8e4b5fdf413dd607ba15bc))
* **migrations:** formlabel help popover replaces FormDescription ([#1106](https://github.com/cellajs/cella/issues/1106)) ([4766180](https://github.com/cellajs/cella/commit/47661801e3d7dd4e1f0b90c386a8a2863ecec2c7))
* reduce Markdown by 29% without dropping rules ([#1127](https://github.com/cellajs/cella/issues/1127)) ([45e881a](https://github.com/cellajs/cella/commit/45e881a7a0ec1bdcdd10c19ebcb8bf80ee2cae2f))
* remove paragraphs that restate another doc, fix eight doc contradictions ([#1130](https://github.com/cellajs/cella/issues/1130)) ([386ed48](https://github.com/cellajs/cella/commit/386ed483b530529719b04e12be8c752aabfbe7fa))


### 🧹 Chores

* bump biome to 2.5.10 and add channel-path resolver seam ([#1111](https://github.com/cellajs/cella/issues/1111)) ([b703122](https://github.com/cellajs/cella/commit/b703122d577dee4a4cab9ddfa7d414d1c35f2f1b))
* docs alignment ([#1117](https://github.com/cellajs/cella/issues/1117)) ([ec67c60](https://github.com/cellajs/cella/commit/ec67c605a17c8e88466c3be52b4e4fd5a70fc4db))
* update dependencies ([#1102](https://github.com/cellajs/cella/issues/1102)) ([781bc72](https://github.com/cellajs/cella/commit/781bc72088ad069747fe5f52b41b298f226dc7df))
* update dependencies ([#1118](https://github.com/cellajs/cella/issues/1118)) ([28760c7](https://github.com/cellajs/cella/commit/28760c79a4e492b83a77d87be3b295114a6bdfe7))

## [0.9.8](https://github.com/cellajs/cella/compare/0.9.7...0.9.8) (2026-08-24)


### 🎉 New features

* joined button hover-swap X with dropdowner leave popconfirm ([#1097](https://github.com/cellajs/cella/issues/1097)) ([6fafcf1](https://github.com/cellajs/cella/commit/6fafcf1d41b330a8579324c62b7d012ab9edf619))
* retire common fork drift via registry seam, counts seam and docs glob ([#1100](https://github.com/cellajs/cella/issues/1100)) ([e5fd19b](https://github.com/cellajs/cella/commit/e5fd19b3c2ea4381f462953f16dd9a89536ba0af))


### 🐞 Bug fixes

* **ci:** exempt release changelog from app-vocabulary gate ([#1101](https://github.com/cellajs/cella/issues/1101)) ([0a06c49](https://github.com/cellajs/cella/commit/0a06c4973836f2d55328100f23866c68392ad637))
* **test:** pick a materializer-free product type in yjs-materializers test ([#1099](https://github.com/cellajs/cella/issues/1099)) ([9af8689](https://github.com/cellajs/cella/commit/9af8689e982ee2dbd9bd22f71131757b28a2b06f))

## [0.9.7](https://github.com/cellajs/cella/compare/0.9.6...0.9.7) (2026-08-24)


### 🎉 New features

* projectcampus upstream intake round 2 ([#1095](https://github.com/cellajs/cella/issues/1095)) ([035f3a2](https://github.com/cellajs/cella/commit/035f3a2871a5f1269eb7f9a0818b04ac69b8e2bb))


### 🐞 Bug fixes

* stop infinite paging on drifted totals + settle CDC slot before counter recalc ([#1096](https://github.com/cellajs/cella/issues/1096)) ([263b0cd](https://github.com/cellajs/cella/commit/263b0cdae42f8bc51e234e2069e780dc60f4861d))


### 🔧 Small improvements

* **infra:** async exec so the registry wait really overlaps the frontend build ([#1093](https://github.com/cellajs/cella/issues/1093)) ([a000598](https://github.com/cellajs/cella/commit/a000598a770050f5895fdb3ae5ef4092d2ed6336))

## [0.9.6](https://github.com/cellajs/cella/compare/0.9.5...0.9.6) (2026-08-20)


### 🔧 Small improvements

* **infra:** Tier 1 deploy critical-path trims + honest singleVM cutover ([#1091](https://github.com/cellajs/cella/issues/1091)) ([8240177](https://github.com/cellajs/cella/commit/8240177c448144ec42a4ce3cf045c37aa676a28a))

## [0.9.5](https://github.com/cellajs/cella/compare/0.9.4...0.9.5) (2026-08-19)


### 🐞 Bug fixes

* **infra:** defer Caddy's Cache-Control so it replaces the origin's ([#1088](https://github.com/cellajs/cella/issues/1088)) ([7718aea](https://github.com/cellajs/cella/commit/7718aea70fb7a2a1afa34223aeabc13efa6583a5))


### 🔧 Small improvements

* **frontend:** keep the editor out of startup, defer the upload service ([#1089](https://github.com/cellajs/cella/issues/1089)) ([f3a68b6](https://github.com/cellajs/cella/commit/f3a68b635280198a9239a59d5249c401ad1d1531))

## [0.9.4](https://github.com/cellajs/cella/compare/0.9.3...0.9.4) (2026-08-19)


### 🐞 Bug fixes

* **frontend:** floating-nav touch taps via touchend + shorter reset cooldown ([#1086](https://github.com/cellajs/cella/issues/1086)) ([3edf532](https://github.com/cellajs/cella/commit/3edf5323f19ad298731d66757ffbcb35a5b9a586))


### 🔧 Small improvements

* bundle the server runtimes, load 15 packages instead of 500 ([#1084](https://github.com/cellajs/cella/issues/1084)) ([3431973](https://github.com/cellajs/cella/commit/343197314f0a72712f6ba1cd079b5376a907dcc5))
* install only what the services load, cutting the backend image by a third ([#1087](https://github.com/cellajs/cella/issues/1087)) ([a2d3c77](https://github.com/cellajs/cella/commit/a2d3c77443f0e0a2b0a8aa3187d391d4447d133a))
* name the OTel instrumentations instead of installing all 41 ([#1083](https://github.com/cellajs/cella/issues/1083)) ([e2d4fa9](https://github.com/cellajs/cella/commit/e2d4fa90150ed52b904931dfa7a54700aa93cdd7))

## [0.9.3](https://github.com/cellajs/cella/compare/0.9.2...0.9.3) (2026-08-19)


### 🎉 New features

* dependency and bundle-size tooling, halve the frontend boot path ([#1082](https://github.com/cellajs/cella/issues/1082)) ([fc6d2ca](https://github.com/cellajs/cella/commit/fc6d2ca7d46c9ed1e59ce43dd51006b4e4dd2405))
* **frontend:** animate row reorder in data grid via row-box mode ([#1066](https://github.com/cellajs/cella/issues/1066)) ([8c8cb51](https://github.com/cellajs/cella/commit/8c8cb512e1c6c361235b555b7bc97a05937660f4))
* **frontend:** inactive badge on last-seen, profile content owns its container ([#1074](https://github.com/cellajs/cella/issues/1074)) ([31aa328](https://github.com/cellajs/cella/commit/31aa3284b37a092f38f0dd9bee0998feedc41fb0))
* **frontend:** show root package version on docs landing page ([#1061](https://github.com/cellajs/cella/issues/1061)) ([bebfea9](https://github.com/cellajs/cella/commit/bebfea99cdcedbbf41dde0291f685876d8a1eade))
* **frontend:** show single healthy summary in info panel status section ([#1065](https://github.com/cellajs/cella/issues/1065)) ([0c32eb9](https://github.com/cellajs/cella/commit/0c32eb9083b54b8e5bc764a042a24bf19bf5fa28))
* **frontend:** tab descriptions in the tabs arrangement card ([#1081](https://github.com/cellajs/cella/issues/1081)) ([4a2071e](https://github.com/cellajs/cella/commit/4a2071e4bf9622c3d4c51990d7f3aa35188a4173))
* projectcampus upstream intake (proposals 1-15) ([#1069](https://github.com/cellajs/cella/issues/1069)) ([5194484](https://github.com/cellajs/cella/commit/51944844d7be28f916c2370f1ad5d811f6b9676c))
* single devPorts knob for local dev service ports ([#1067](https://github.com/cellajs/cella/issues/1067)) ([4853e28](https://github.com/cellajs/cella/commit/4853e28fc2ab48ce8f2d9295433a66671857b5fa))


### 🐞 Bug fixes

* **backend:** accept any membership in the org in orgGuard ([#1073](https://github.com/cellajs/cella/issues/1073)) ([2c27a3f](https://github.com/cellajs/cella/commit/2c27a3f038884f08f40711883cb463579e0d4201))
* fall back to port 3000 when deriving storybook port ([#1075](https://github.com/cellajs/cella/issues/1075)) ([0e96d34](https://github.com/cellajs/cella/commit/0e96d3422118be1a8c02607d1de0aefd6924e13f))
* **frontend:** collapse docs sidebar branches only from the route they point at ([#1070](https://github.com/cellajs/cella/issues/1070)) ([73e2a9f](https://github.com/cellajs/cella/commit/73e2a9f68c61efacf31dea5dcb701dd282927877))
* **frontend:** grids no longer set their own page padding ([#1080](https://github.com/cellajs/cella/issues/1080)) ([3d4475a](https://github.com/cellajs/cella/commit/3d4475a1446e9080c0533d800a4eabd1823253ed))
* **frontend:** keep role visible in menu sheet item, append submenu count only in compact menu ([#1064](https://github.com/cellajs/cella/issues/1064)) ([663b048](https://github.com/cellajs/cella/commit/663b0487cefcccc14b3bf69f4bc759dbc2fb2d66))
* **frontend:** probe session cookie before bouncing signed-in users to authenticate ([#1063](https://github.com/cellajs/cella/issues/1063)) ([8619309](https://github.com/cellajs/cella/commit/861930925ad35e519915bc3819553f4d473bf987))
* **frontend:** scope role selectors to the channel's role vocabulary ([#1071](https://github.com/cellajs/cella/issues/1071)) ([18216c7](https://github.com/cellajs/cella/commit/18216c7ffee4612d8f4898da2e09e9bdba12146e))
* **infra:** retire release SHA from shell + close CI/CD injection-class gaps ([#1078](https://github.com/cellajs/cella/issues/1078)) ([388e408](https://github.com/cellajs/cella/commit/388e408e6575c197dd086ec89ad329191048ef75))


### 🧹 Chores

* adopt projectcampus comment budget ([#1076](https://github.com/cellajs/cella/issues/1076)) ([aeb42a3](https://github.com/cellajs/cella/commit/aeb42a3d61328b2db85869071cc7c254932c1447))
* **infra:** prune unreferenced package scripts, gate compose drift in CI ([#1077](https://github.com/cellajs/cella/issues/1077)) ([85181d0](https://github.com/cellajs/cella/commit/85181d0e983c19b4a0f54899de6642c191ec3082))

## [0.9.2](https://github.com/cellajs/cella/compare/0.9.1...0.9.2) (2026-08-15)


### 🐞 Bug fixes

* **frontend:** tab drag preview label + lone entity grid tile width ([#1059](https://github.com/cellajs/cella/issues/1059)) ([98df2d2](https://github.com/cellajs/cella/commit/98df2d28524b61378fe0d432a0784a7ea0f61946))


### 🔧 Small improvements

* **infra:** take reap and per-key HEAD probes off the deploy critical path ([#1060](https://github.com/cellajs/cella/issues/1060)) ([8e13d4f](https://github.com/cellajs/cella/commit/8e13d4f22f65d668ee8f5d0f221773c8764946f1))


### 🧹 Chores

* **deps:** minor/patch dependency sweep, migrate blocknote 0.54 highlighter ([#1056](https://github.com/cellajs/cella/issues/1056)) ([23d23da](https://github.com/cellajs/cella/commit/23d23dada548db41c5092b82eaa8f21b93b96a74))

## [0.9.1](https://github.com/cellajs/cella/compare/0.9.0...0.9.1) (2026-08-14)


### 🎉 New features

* **auth:** carry post-auth deep-link redirect through magic link, OAuth and MFA ([#1054](https://github.com/cellajs/cella/issues/1054)) ([e297a3c](https://github.com/cellajs/cella/commit/e297a3c5dc5afc46eeab504f41d7e169c4c095fa))


### 🐞 Bug fixes

* **auth:** create OAuth client auth lazily so empty secrets don't crash module load ([#1053](https://github.com/cellajs/cella/issues/1053)) ([960c00f](https://github.com/cellajs/cella/commit/960c00f1ea2fef0dfc15a759c56206afc131ec05))
* **backend:** derive membership mock ancestor IDs from the channel row ([#1048](https://github.com/cellajs/cella/issues/1048)) ([c2ef748](https://github.com/cellajs/cella/commit/c2ef7485abc1396a5716fcb17edc20e7502d0b72))
* **infra:** boot-diag empty-bucket guidance and boot.log selection ([#1049](https://github.com/cellajs/cella/issues/1049)) ([c73c84b](https://github.com/cellajs/cella/commit/c73c84b84cd115132fdb1afec74c459a7399f7a1))
* **tests:** adopt projectcampus fixes — hierarchy seeding, fixture parity, flaky cleanup ([#1046](https://github.com/cellajs/cella/issues/1046)) ([be54736](https://github.com/cellajs/cella/commit/be54736548ea3c5e79cc5b7debd17be5efe3a2a9))


### 🔧 Small improvements

* **auth:** replace deprecated arctic and [@oslojs](https://github.com/oslojs) packages ([#1052](https://github.com/cellajs/cella/issues/1052)) ([837e570](https://github.com/cellajs/cella/commit/837e570c8104e87b3c12b71f8bd8673933b12702))
* **blocknote:** align UI adapter with @blocknote/shadcn 0.53 Base UI contract ([#1055](https://github.com/cellajs/cella/issues/1055)) ([848d116](https://github.com/cellajs/cella/commit/848d1165e2cae1e61398780285343cf7afa46668))
* **infra:** shared iam-client + doc sweeps (teardown, vocabulary, credentials) ([#1045](https://github.com/cellajs/cella/issues/1045)) ([5dc9921](https://github.com/cellajs/cella/commit/5dc9921f25976196edf37129350d70ddfba3e1b6))


### 📖 Documentation

* **cella:** sync skill routes commit/ship through the CLI, never plain git ([#1042](https://github.com/cellajs/cella/issues/1042)) ([5fe6e8d](https://github.com/cellajs/cella/commit/5fe6e8d2c620df48d135a86a5204253bf8dfb453))
* **skills:** consolidate agent skills into cella/skills ([#1043](https://github.com/cellajs/cella/issues/1043)) ([d4d080e](https://github.com/cellajs/cella/commit/d4d080ef481721e94dd41efc518c635d9d622111))


### 🧹 Chores

* **deps:** minor/patch dependency sweep, hold @hono/zod-openapi at 1.5.1 ([#1051](https://github.com/cellajs/cella/issues/1051)) ([a75b7f2](https://github.com/cellajs/cella/commit/a75b7f2ff24d646047c5a773302c5184fc93d9b6))
* **lint:** clear comment-style backlog and make the style pass blocking ([#1050](https://github.com/cellajs/cella/issues/1050)) ([93bbd15](https://github.com/cellajs/cella/commit/93bbd15887e60f31b6484d3559ea122e2092cdd7))

## [0.9.0](https://github.com/cellajs/cella/compare/0.8.8...0.9.0) (2026-08-13)


### ⚠ BREAKING CHANGES

* **infra:** deploy vocabulary roll — start-first/stop-first, pathPrefix, storeOutputs ([#1038](https://github.com/cellajs/cella/issues/1038))

### 🎉 New features

* **infra:** deploy vocabulary roll — start-first/stop-first, pathPrefix, storeOutputs ([#1038](https://github.com/cellajs/cella/issues/1038)) ([373534c](https://github.com/cellajs/cella/commit/373534c67435643513b252f4c22473b6a0c7ba5f))


### 🐞 Bug fixes

* **deploy:** stop freezing stable-named /static files behind immutable caches ([#1040](https://github.com/cellajs/cella/issues/1040)) ([7efca24](https://github.com/cellajs/cella/commit/7efca249a71a2ca79130bb77bb2d558816f91a19))


### 🔧 Small improvements

* **infra:** smoke derives URLs by role + boot service-key tests ([#1039](https://github.com/cellajs/cella/issues/1039)) ([4e88635](https://github.com/cellajs/cella/commit/4e88635ed5fdb26bba79c3c1141f3bc9f25f7d61))

## [0.8.8](https://github.com/cellajs/cella/compare/0.8.7...0.8.8) (2026-08-12)


### 🎉 New features

* **infra:** P3 — status provider registry, generic store outputs, config-owned telemetry sink ([#1036](https://github.com/cellajs/cella/issues/1036)) ([6a8484f](https://github.com/cellajs/cella/commit/6a8484f71e8ecf2e5a14381151794ef3d4f37c3b))

## [0.8.7](https://github.com/cellajs/cella/compare/0.8.6...0.8.7) (2026-08-11)


### 🎉 New features

* **infra:** P2 — external stores + optional app object storage ([#1034](https://github.com/cellajs/cella/issues/1034)) ([d09a693](https://github.com/cellajs/cella/commit/d09a6938fb5bab6dc029478ffa11d2c5afeb4b96))


### 🐞 Bug fixes

* **config:** explicit .ts import extensions for Vite 8 'native' config loader ([#1033](https://github.com/cellajs/cella/issues/1033)) ([f599554](https://github.com/cellajs/cella/commit/f599554b897635fb3f057d63d3efb9818c496084))

## [0.8.6](https://github.com/cellajs/cella/compare/0.8.5...0.8.6) (2026-08-11)


### 🐞 Bug fixes

* **infra:** correctness batch — apex derivation, teardown lock, engine gate, redis posture ([#1030](https://github.com/cellajs/cella/issues/1030)) ([7a01592](https://github.com/cellajs/cella/commit/7a01592bcc874ba173c7aed442f2bcca1cb2b7fd))
* **infra:** deploy-path guardrails — mint staging, per-rule drift, CI assert row, follower gate ([#1032](https://github.com/cellajs/cella/issues/1032)) ([50723d5](https://github.com/cellajs/cella/commit/50723d5a828448941f9369040476c9d3fcb1b693))

## [0.8.5](https://github.com/cellajs/cella/compare/0.8.4...0.8.5) (2026-08-11)


### 🔧 Small improvements

* **infra:** trim sweep — converge dedup, orphan-adoption removal, status compression ([#1028](https://github.com/cellajs/cella/issues/1028)) ([c9daca6](https://github.com/cellajs/cella/commit/c9daca6231f6e4b04ae8f95f9fe6c784db55d26b))

## [0.8.4](https://github.com/cellajs/cella/compare/0.8.3...0.8.4) (2026-08-10)


### 🐞 Bug fixes

* **infra:** release the apply stack lock on every exit + secret-paths rename ([#1025](https://github.com/cellajs/cella/issues/1025)) ([7aac0ab](https://github.com/cellajs/cella/commit/7aac0ab315c5c17e8a2c3b20cea551f17d1b53c8))
* **infra:** tolerate migration-owned privilege drift on managed postgres ([#1027](https://github.com/cellajs/cella/issues/1027)) ([2c51730](https://github.com/cellajs/cella/commit/2c5173088e540d4bbac7e26784deb852b8e12224))

## [0.8.3](https://github.com/cellajs/cella/compare/0.8.2...0.8.3) (2026-08-10)


### 🐞 Bug fixes

* **infra:** IAM v2 migration prep — state-identity override, key-mint fix, worker health probes ([#1021](https://github.com/cellajs/cella/issues/1021)) ([542c9aa](https://github.com/cellajs/cella/commit/542c9aa31ac222085d161c8007432a49e7b9e539))
* **infra:** union folded services into the singleVM host's secret-path grant ([#1022](https://github.com/cellajs/cella/issues/1022)) ([40626c0](https://github.com/cellajs/cella/commit/40626c0cb17231e4434b5eed5428ccf453f5d987))
* yjs docker ([#1019](https://github.com/cellajs/cella/issues/1019)) ([83b95fb](https://github.com/cellajs/cella/commit/83b95fb03a4612e6b205f603a74c77de6dd13276))


### 🔧 Small improvements

* **infra:** IAM v2 only — delete the migration machinery (sweep tranche 2) ([#1024](https://github.com/cellajs/cella/issues/1024)) ([d446aca](https://github.com/cellajs/cella/commit/d446acae2e44dc2b2b5ba8a1b1c5f4096f88dc02))
* **infra:** strip IAM v1 legacy model (deprecation sweep tranche 1) ([#1023](https://github.com/cellajs/cella/issues/1023)) ([a391433](https://github.com/cellajs/cella/commit/a39143386cf95dda0167721c4752055351970278))

## [0.8.2](https://github.com/cellajs/cella/compare/0.8.1...0.8.2) (2026-08-06)


### 🐞 Bug fixes

* **deploy:** drop deleted locales/package.json from Dockerfile manifests stage ([#1016](https://github.com/cellajs/cella/issues/1016)) ([8245b23](https://github.com/cellajs/cella/commit/8245b2378bee391bdc611f636cc86f85bf99da5b))


### 🧹 Chores

* deps ([#1018](https://github.com/cellajs/cella/issues/1018)) ([8dd0912](https://github.com/cellajs/cella/commit/8dd0912c2517f7c18e747c90e3f52311638f3918))

## [0.8.1](https://github.com/cellajs/cella/compare/0.8.0...0.8.1) (2026-08-06)


### 🎉 New features

* **frontend:** resolve tab landing and disabled-tab guard at route level ([#1009](https://github.com/cellajs/cella/issues/1009)) ([17492bb](https://github.com/cellajs/cella/commit/17492bb4e8be656eff0cfe258d830f5258507519))
* **frontend:** visible header on tabs card + forward off disabled tabs ([#1007](https://github.com/cellajs/cella/issues/1007)) ([615fc5b](https://github.com/cellajs/cella/commit/615fc5ba116c374e30174038b37ceb07dec36a11))


### 🐞 Bug fixes

* **frontend:** mobile viewport height strategy ([#1005](https://github.com/cellajs/cella/issues/1005)) ([00993fc](https://github.com/cellajs/cella/commit/00993fce50d2c7e3de13b5495f453c563b127947))
* **frontend:** truthful lucide size attrs and icon-lg on menu-sheet buttons ([#1014](https://github.com/cellajs/cella/issues/1014)) ([d7fca0c](https://github.com/cellajs/cella/commit/d7fca0c9ab9bfb900022387e3bb3ce3dbc388abb))
* **i18n:** repair locales pipeline, i18n Ally resolution, and remove dead locale code ([#1008](https://github.com/cellajs/cella/issues/1008)) ([a705ea0](https://github.com/cellajs/cella/commit/a705ea01e233b902132da0af917189aeae6fb16b))
* **infra:** repair full-mode tests broken by lint consolidation ([#1006](https://github.com/cellajs/cella/issues/1006)) ([947527a](https://github.com/cellajs/cella/commit/947527a96398a04a20f6ea1a9ebc03d07e21c4ba))
* **sdk:** format generated output again by bypassing VCS ignore in biome step ([#1004](https://github.com/cellajs/cella/issues/1004)) ([06b228b](https://github.com/cellajs/cella/commit/06b228bf32c76965e920d13df7059d5f85a9bbf6))
* **tests:** repair full-mode tests broken by worker env dedupe ([#1013](https://github.com/cellajs/cella/issues/1013)) ([ea59464](https://github.com/cellajs/cella/commit/ea59464368fccc331ff8bc40ca3d706d98c996fb))


### 🔧 Small improvements

* **frontend:** headless settings placements ([#1002](https://github.com/cellajs/cella/issues/1002)) ([ca17240](https://github.com/cellajs/cella/commit/ca172401a7ed863349aa9652185467eae2cec974))
* **tenants:** remove manual tenant creation ([#1003](https://github.com/cellajs/cella/issues/1003)) ([df8f14d](https://github.com/cellajs/cella/commit/df8f14dcb3c0f6427696030b829efa210732e8eb))
* **workers:** align backend/cdc/yjs on drizzle + hono ([#1010](https://github.com/cellajs/cella/issues/1010)) ([9fafabc](https://github.com/cellajs/cella/commit/9fafabc5c1af3e25a2c3e9f325cf12fbaa9fff09))


### 🧹 Chores

* **lint:** consolidate style checks + simplify biome and extend lint scope ([#1000](https://github.com/cellajs/cella/issues/1000)) ([cdcb70a](https://github.com/cellajs/cella/commit/cdcb70a2e466d22af9c347403a8ae61d48db6e50))
* **workers:** dedupe cdc/yjs env, poll defaults, health lag + test gating ([#1011](https://github.com/cellajs/cella/issues/1011)) ([2e18afc](https://github.com/cellajs/cella/commit/2e18afc1711acee5e9080f564866e01742d52d48))

## [0.8.0](https://github.com/cellajs/cella/compare/0.7.0...0.8.0) (2026-08-04)


### ⚠ BREAKING CHANGES

* **infra:** IAM model rewrite — per-mode principals, per-deploy keys, path-scoped secrets ([#989](https://github.com/cellajs/cella/issues/989))

### 🎉 New features

* **infra:** IAM model rewrite — per-mode principals, per-deploy keys, path-scoped secrets ([#989](https://github.com/cellajs/cella/issues/989)) ([9285462](https://github.com/cellajs/cella/commit/9285462b9a81957626403db0c13c96bfd014ad1a))


### 🐞 Bug fixes

* **backend:** include committed tree hash in openapi cache fingerprint ([#996](https://github.com/cellajs/cella/issues/996)) ([bacf716](https://github.com/cellajs/cella/commit/bacf71644dd5113339fd53adbedc2a38597ee611))
* **frontend:** build onboarding steps lazily to avoid i18n module-load crash ([#994](https://github.com/cellajs/cella/issues/994)) ([ff08151](https://github.com/cellajs/cella/commit/ff08151a1c5239a2f89383e35343a8da00ae3776))
* **frontend:** splice blocknote-created attachments into the canonical list cache ([#998](https://github.com/cellajs/cella/issues/998)) ([b73ef8d](https://github.com/cellajs/cella/commit/b73ef8da048bdfa0b627b794a708a7cccb0bf29d))
* **infra:** ignore rule drift on bootstrap-owned VM IAM policies (CI can't write IAM) ([#991](https://github.com/cellajs/cella/issues/991)) ([5578728](https://github.com/cellajs/cella/commit/55787282b219b236fb9f3e650807ccdc1c0cb71c))
* **infra:** prefer AWS_* credentials for the control-store read ([#995](https://github.com/cellajs/cella/issues/995)) ([3afe85a](https://github.com/cellajs/cella/commit/3afe85a452a41e754a5e01453abd5ffbbe468e96))
* **infra:** treat extra read-only VM grants as benign drift, not a deploy blocker ([#993](https://github.com/cellajs/cella/issues/993)) ([f02dfda](https://github.com/cellajs/cella/commit/f02dfda462293960ecb7d483959e9179d233723d))
* **infra:** valid Scaleway CORS action casing + keep legacy vm-reader policy unchanged ([#990](https://github.com/cellajs/cella/issues/990)) ([4db9269](https://github.com/cellajs/cella/commit/4db9269dd216f9d3f3271a4daa68d667753f5193))


### 📖 Documentation

* deprecate child-side product host FKs in favor of owned embeddings ([#999](https://github.com/cellajs/cella/issues/999)) ([97230a4](https://github.com/cellajs/cella/commit/97230a47c1bf4ca92e29261719396b41ec6466a5))


### 🧹 Chores

* **infra:** decommission staging — drop committed stack config ([#987](https://github.com/cellajs/cella/issues/987)) ([8f5c526](https://github.com/cellajs/cella/commit/8f5c526dc8b0eee05dbd54740562b8d7c9db38ba))
* **infra:** one-off workflow to prune a URN from Pulumi state ([#992](https://github.com/cellajs/cella/issues/992)) ([ecbf312](https://github.com/cellajs/cella/commit/ecbf312a264851d3811b51e04a0530a1853dca02))
* ui improvements and fixes ([#997](https://github.com/cellajs/cella/issues/997)) ([82c7616](https://github.com/cellajs/cella/commit/82c761671c432502a3ba4095919ef42dd046865c))

## [0.7.0](https://github.com/cellajs/cella/compare/0.6.1...0.7.0) (2026-07-30)


### ⚠ BREAKING CHANGES

* move cella config/manifest/migrations into the cella/ folder ([#983](https://github.com/cellajs/cella/issues/983))
* **frontend:** frontend module registry, UI placements, and per-channel tools config ([#982](https://github.com/cellajs/cella/issues/982))
* collapse attachment variant keys into a single jsonb map ([#979](https://github.com/cellajs/cella/issues/979))

### 🎉 New features

* collapse attachment variant keys into a single jsonb map ([#979](https://github.com/cellajs/cella/issues/979)) ([d3c3c63](https://github.com/cellajs/cella/commit/d3c3c63b57d28c52f8ef224f5f608073f9bd1a8e))
* **frontend:** frontend module registry, UI placements, and per-channel tools config ([#982](https://github.com/cellajs/cella/issues/982)) ([2f249fa](https://github.com/cellajs/cella/commit/2f249fa6bcc3d740fd1bf656033ee1440dbdc6d3))
* **frontend:** gate Maple telemetry on a dedicated VITE_MAPLE opt-in ([#984](https://github.com/cellajs/cella/issues/984)) ([901ee4a](https://github.com/cellajs/cella/commit/901ee4a2e350a2d3a5b8e8f4f9dc0da11dc79d8c))
* **infra:** general-purpose plan phases P1-P3.5 (de-cella gate, store plugins, secret ownership, container collocation) ([#980](https://github.com/cellajs/cella/issues/980)) ([7bac7b0](https://github.com/cellajs/cella/commit/7bac7b0657c7edab99dae2d6a9c70b2ff2b5257f))
* move cella config/manifest/migrations into the cella/ folder ([#983](https://github.com/cellajs/cella/issues/983)) ([ff757dc](https://github.com/cellajs/cella/commit/ff757dcabf23d553399c6bcd19a3441ffbae17ea))


### 🐞 Bug fixes

* **backend:** adopt entity-agnostic raak contributions (audit-user, oauth, schema tests) ([#977](https://github.com/cellajs/cella/issues/977)) ([3829feb](https://github.com/cellajs/cella/commit/3829feb1e72f014f99c7056090e534060746b0cf))
* **backend:** make requests unique-signup index deploy-safe and race-safe ([#985](https://github.com/cellajs/cella/issues/985)) ([d8b34fb](https://github.com/cellajs/cella/commit/d8b34fbf74bcef2412f35e3b7b41c9a542733501))
* **infra:** keep DB-exposure state out of the committed stack config ([#974](https://github.com/cellajs/cella/issues/974)) ([11bad96](https://github.com/cellajs/cella/commit/11bad969de1d1c9f2a16a62199dea9b87af903be))


### 🏗️ Build & deps

* **deploy:** gate staging auto-deploy on a bootstrapped stack ([#978](https://github.com/cellajs/cella/issues/978)) ([1dd8377](https://github.com/cellajs/cella/commit/1dd8377fd6f6510da45ee6fd852e0e7ef4c2d245))


### 🧹 Chores

* adopt raak generic contributions (docs, schema exports, cella-sync skill) ([#981](https://github.com/cellajs/cella/issues/981)) ([cc97795](https://github.com/cellajs/cella/commit/cc97795ca4c8b96886dbeba12b0c138aea2c59ef))
* **ci:** always deploy staging on push to main; remove infra-preview workflow ([#973](https://github.com/cellajs/cella/issues/973)) ([42e4a65](https://github.com/cellajs/cella/commit/42e4a651fee851152ee911576592f7a5c8b34a9d))
* fix tests ([#986](https://github.com/cellajs/cella/issues/986)) ([4271079](https://github.com/cellajs/cella/commit/4271079e43f3dfda8d49e05a5883708fb93e2ace))
* **infra:** run staging single-VM (co-host cdc in the backend) ([#976](https://github.com/cellajs/cella/issues/976)) ([3e4c3e8](https://github.com/cellajs/cella/commit/3e4c3e857d42554dc72fd39d647f47c08962d684))

## [0.6.1](https://github.com/cellajs/cella/compare/0.6.0...0.6.1) (2026-07-29)


### 🔧 Small improvements

* **backend:** adopt raak upstream (module hub, mutation bus, query/schema conventions, drop OperationResult) ([#972](https://github.com/cellajs/cella/issues/972)) ([317730b](https://github.com/cellajs/cella/commit/317730b95e578f58c231709be54f121906deaa7f))
* faster SW install and reload UX (serwist, chunking, compression) ([#961](https://github.com/cellajs/cella/issues/961)) ([201e68d](https://github.com/cellajs/cella/commit/201e68dc55e6c9e72ec6e973386258cbd155dfe4))
* **frontend:** rename appDb/appKvStore family to localUser* ([#969](https://github.com/cellajs/cella/issues/969)) ([e1a6ee5](https://github.com/cellajs/cella/commit/e1a6ee5b9a97bb5ce9e626c73c9729542a98d5da))
* **frontend:** use vanilla stores for imperative state ([#967](https://github.com/cellajs/cella/issues/967)) ([a5a2fad](https://github.com/cellajs/cella/commit/a5a2fad188f228f934dbb9c2d8e72c8bb9e5e645))
* remove unused onboarding demo-data seed hook ([#968](https://github.com/cellajs/cella/issues/968)) ([ff0ff9d](https://github.com/cellajs/cella/commit/ff0ff9d2abbab5b0caf92ef349f6603db9632305))
* standardize template app vocabulary ([#970](https://github.com/cellajs/cella/issues/970)) ([74283bb](https://github.com/cellajs/cella/commit/74283bbd7c62afeae4498ac5f50b1440f86791d2))


### 🧹 Chores

* flag agent-associated prose ([#963](https://github.com/cellajs/cella/issues/963)) ([159d724](https://github.com/cellajs/cella/commit/159d7247a34c085630350c142a41d8ffce51f6b9))
* triage raak contributions pull (keep template gains, drop domain leaks) ([#965](https://github.com/cellajs/cella/issues/965)) ([f88e045](https://github.com/cellajs/cella/commit/f88e045134c257df3d1f3ee7d43ce423a38cf490))
* update deps ([#971](https://github.com/cellajs/cella/issues/971)) ([d70ec57](https://github.com/cellajs/cella/commit/d70ec57959ca80ee4d28eef0ab3f3fd2a4d87916))

## [0.6.0](https://github.com/cellajs/cella/compare/0.5.7...0.6.0) (2026-07-23)


### ⚠ BREAKING CHANGES

* batch presigned URLs replace the single presign endpoint ([#957](https://github.com/cellajs/cella/issues/957))
* replace unchecked type assertions that hid real defects ([#956](https://github.com/cellajs/cella/issues/956))
* rename attachment storage flag to publicBucket ([#954](https://github.com/cellajs/cella/issues/954))
* consolidate permission vocabulary onto repo terms ([#955](https://github.com/cellajs/cella/issues/955))
* public read is a flag, not a mode ([#953](https://github.com/cellajs/cella/issues/953))
* hierarchy as single source of truth (config, guards, row location, path column) ([#952](https://github.com/cellajs/cella/issues/952))
* breaking change migration structure renewal and renaming ([#942](https://github.com/cellajs/cella/issues/942))

### 🎉 New features

* batch presigned URLs replace the single presign endpoint ([#957](https://github.com/cellajs/cella/issues/957)) ([26208e6](https://github.com/cellajs/cella/commit/26208e657d67a55942a019372994592a788ee4cd))
* breaking change migration structure renewal and renaming ([#942](https://github.com/cellajs/cella/issues/942)) ([b4b40b8](https://github.com/cellajs/cella/commit/b4b40b806bd2b9ec8a747168fc4b074b2cca6b11))
* hierarchy as single source of truth (config, guards, row location, path column) ([#952](https://github.com/cellajs/cella/issues/952)) ([df50a60](https://github.com/cellajs/cella/commit/df50a6025c9af3ee73ca4e51864b50bb69ceab34))
* owned embedding lifecycle ([#960](https://github.com/cellajs/cella/issues/960)) ([51028b6](https://github.com/cellajs/cella/commit/51028b67e5a1cd17c378bee4d4d55af24b408029))


### 🐞 Bug fixes

* index each list item as its own docs search section ([#959](https://github.com/cellajs/cella/issues/959)) ([4cf7fe5](https://github.com/cellajs/cella/commit/4cf7fe53dd16ecf35588360d3181fdaa80812420))
* release tab leadership when leaving the app ([#951](https://github.com/cellajs/cella/issues/951)) ([baa38f0](https://github.com/cellajs/cella/commit/baa38f0e4b1ce5c36f0729eecdd1376cf70946a6))
* seq necessary in catchup tests ([#946](https://github.com/cellajs/cella/issues/946)) ([c908b99](https://github.com/cellajs/cella/commit/c908b990ce115695882fdbb83027763f5e0fa310))


### 🔧 Small improvements

* align toaster API with Sonner ([#949](https://github.com/cellajs/cella/issues/949)) ([5c375ca](https://github.com/cellajs/cella/commit/5c375cae665fec920e5f4740853b6aad0732d51e))
* back to useMutation, cleanup query.ts files ([#950](https://github.com/cellajs/cella/issues/950)) ([0538424](https://github.com/cellajs/cella/commit/0538424b2ede266a0b0be1011549e57e0b682376))
* consolidate permission vocabulary onto repo terms ([#955](https://github.com/cellajs/cella/issues/955)) ([1642b7d](https://github.com/cellajs/cella/commit/1642b7dc9dbd857726d2a0f317dda68178d7251f))
* improve app alignment ([#943](https://github.com/cellajs/cella/issues/943)) ([6f21e07](https://github.com/cellajs/cella/commit/6f21e0737de691963c31250ae7ea09ff543b239d))
* public read is a flag, not a mode ([#953](https://github.com/cellajs/cella/issues/953)) ([702955a](https://github.com/cellajs/cella/commit/702955ae853afd44f21f0b3d78cb6ccd8f445597))
* rename attachment storage flag to publicBucket ([#954](https://github.com/cellajs/cella/issues/954)) ([32847fe](https://github.com/cellajs/cella/commit/32847feb1f8076f615b0ed07beff29ef41b11720))
* replace unchecked type assertions that hid real defects ([#956](https://github.com/cellajs/cella/issues/956)) ([dad46cb](https://github.com/cellajs/cella/commit/dad46cb09d11915af13109016ee9a6a535c5c4ca))


### 🧹 Chores

* imporve add entity todo list md ([#958](https://github.com/cellajs/cella/issues/958)) ([8a71bc8](https://github.com/cellajs/cella/commit/8a71bc872541ee7f46323fac77834e96a9069168))
* improve embedded propagation hints naming ([#947](https://github.com/cellajs/cella/issues/947)) ([a7ee2d2](https://github.com/cellajs/cella/commit/a7ee2d200e07f1711b587f116a7fae2d0b045cd5))
* tighten long-form source comments ([#948](https://github.com/cellajs/cella/issues/948)) ([070d340](https://github.com/cellajs/cella/commit/070d3407d67695ce4ada072cb67431d8881df549))
* update deps ([#945](https://github.com/cellajs/cella/issues/945)) ([6baf179](https://github.com/cellajs/cella/commit/6baf1796cf5f76b9eb475eb7aff7941c12fbb9b9))

## [0.5.7](https://github.com/cellajs/cella/compare/0.5.6...0.5.7) (2026-07-21)


### 🎉 New features

* infra expose db ([#936](https://github.com/cellajs/cella/issues/936)) ([5e83ccb](https://github.com/cellajs/cella/commit/5e83ccb9e3177fddbb51aefd103f46d024a78a67))


### 🐞 Bug fixes

* **cdc:** guard replication-slot self-heal against unwanted recreation ([#939](https://github.com/cellajs/cella/issues/939)) ([51e718e](https://github.com/cellajs/cella/commit/51e718efe0108238abfcd079ff26033899716ae8))


### 🧹 Chores

* code styling alignment query.ts ([#940](https://github.com/cellajs/cella/issues/940)) ([5f721bf](https://github.com/cellajs/cella/commit/5f721bffeacfba3d12ede078e5b5abe0dec5fcac))
* **docs:** drop references to gitignored .todos/ planning files ([#938](https://github.com/cellajs/cella/issues/938)) ([e1aaea2](https://github.com/cellajs/cella/commit/e1aaea2d6c0559ee8abda4f27282dba000e56092))
* rewriting and renaming ([#941](https://github.com/cellajs/cella/issues/941)) ([9f434ff](https://github.com/cellajs/cella/commit/9f434ffc73435fa91fa23d21e61ed6fea2a89339))

## [0.5.6](https://github.com/cellajs/cella/compare/0.5.5...0.5.6) (2026-07-21)


### 🔧 Small improvements

* **frontend:** consolidate the offline-mutation template into shared primitives ([#934](https://github.com/cellajs/cella/issues/934)) ([1027ac8](https://github.com/cellajs/cella/commit/1027ac868fe2da15c4aea0a6a195ffc9cb168bbd))

## [0.5.5](https://github.com/cellajs/cella/compare/0.5.4...0.5.5) (2026-07-20)


### 🎉 New features

* **infra:** expose/unexpose database publicly via the infra CLI ([#932](https://github.com/cellajs/cella/issues/932)) ([bb1b97e](https://github.com/cellajs/cella/commit/bb1b97e1456f14ccb86142c521210eab5542e640))

## [0.5.4](https://github.com/cellajs/cella/compare/0.5.3...0.5.4) (2026-07-20)


### 🐞 Bug fixes

* sw catches all api requests ([#930](https://github.com/cellajs/cella/issues/930)) ([3d6aae8](https://github.com/cellajs/cella/commit/3d6aae89cca5a4d181f5b4d4094c4c3de7657e17))

## [0.5.3](https://github.com/cellajs/cella/compare/0.5.2...0.5.3) (2026-07-20)


### 🎉 New features

* seed system admin from ADMIN_EMAIL in the migrate companion ([#928](https://github.com/cellajs/cella/issues/928)) ([4b4a5a1](https://github.com/cellajs/cella/commit/4b4a5a1b4cccc098fd92a0ba705514e950d36e92))

## [0.5.2](https://github.com/cellajs/cella/compare/0.5.1...0.5.2) (2026-07-20)


### 🏗️ Build & deps

* gate heavy suites on the release PR instead of a deploy-time release-gate ([#925](https://github.com/cellajs/cella/issues/925)) ([e667ae2](https://github.com/cellajs/cella/commit/e667ae2687b7647fa81c288519524ac00b72ff1b))


### 🧹 Chores

* remove hidden true from feat branch types ([#926](https://github.com/cellajs/cella/issues/926)) ([25fcd43](https://github.com/cellajs/cella/commit/25fcd432d86abc48b3ea3e4e4310ecf99136f5e9))

## [0.5.1](https://github.com/cellajs/cella/compare/0.5.0...0.5.1) (2026-07-20)


### 🐞 Bug fixes

* **bench:** make artillery run on Node 24 ([#923](https://github.com/cellajs/cella/issues/923)) ([cce6a82](https://github.com/cellajs/cella/commit/cce6a826ef75a02260a99821dd58cda9d1413237))
* **frontend:** rename multi_tenancy.md to MULTI_TENANCY.md so MDX transforms it ([#921](https://github.com/cellajs/cella/issues/921)) ([d8a3659](https://github.com/cellajs/cella/commit/d8a365934f4e0359a4e59903d5cee824936fbd3f))
* **frontend:** strip text/background color styles on paste in blocknote ([#924](https://github.com/cellajs/cella/issues/924)) ([bab68d7](https://github.com/cellajs/cella/commit/bab68d7d0fe0de1a76309352ff55e02d8f86b230))

## [0.5.0](https://github.com/cellajs/cella/compare/0.4.1...0.5.0) (2026-07-20)


### ⚠ BREAKING CHANGES

* Sequence sync ([#917](https://github.com/cellajs/cella/issues/917))

### 🎉 New features

* **infra:** add "Reset database" CLI task ([#908](https://github.com/cellajs/cella/issues/908)) ([38ef7f6](https://github.com/cellajs/cella/commit/38ef7f6bb21e5218f7e49fd3ae3f2c08933af9bb))
* per-org feature flags, config-driven default org tab, declarative navTab gating ([#911](https://github.com/cellajs/cella/issues/911)) ([d25fa49](https://github.com/cellajs/cella/commit/d25fa49c59fa8cf0badb31ba47a7d8e6d9ac35c7))
* self-heal orphaned deletes in the apply retry loop ([#914](https://github.com/cellajs/cella/issues/914)) ([c566867](https://github.com/cellajs/cella/commit/c566867687a6b0a3ad53c1256ef1ad60b6ecfe0f))
* Sequence sync ([#917](https://github.com/cellajs/cella/issues/917)) ([bb841b0](https://github.com/cellajs/cella/commit/bb841b027fc2bbaa59ac6c6a53bbb5e9e23f1354))
* **system:** send security email on system role changes via CDC ([#910](https://github.com/cellajs/cella/issues/910)) ([c03eefd](https://github.com/cellajs/cella/commit/c03eefd688c892359bd84226702c12385321d086))


### 🐞 Bug fixes

* release and deploy pipeline fix ([#920](https://github.com/cellajs/cella/issues/920)) ([c01ebcc](https://github.com/cellajs/cella/commit/c01ebcce960ff3ad48e333e81ab75a7c8ebf5c3d))
* repair silently-failing side-effect migrations, add migrate-time verification ([#905](https://github.com/cellajs/cella/issues/905)) ([38310cd](https://github.com/cellajs/cella/commit/38310cdb1fbf03d68a6f63c48d1e3d478bdf175b))
* **sync:** derive sub-org viewing from observed queries, not route params ([#912](https://github.com/cellajs/cella/issues/912)) ([ecdd670](https://github.com/cellajs/cella/commit/ecdd6704c47dfac9c3dbef26f14dcd39a1249314))
* **test:** drop the impossible ON CONFLICT arbiter on partitioned seen_by ([#909](https://github.com/cellajs/cella/issues/909)) ([aebe4c3](https://github.com/cellajs/cella/commit/aebe4c3dad9891d54f40d832460b6a1fd6ec4bbd))


### 🔧 Small improvements

* **attachment:** rework the frontend attachment module ([#906](https://github.com/cellajs/cella/issues/906)) ([59f4998](https://github.com/cellajs/cella/commit/59f4998015a39335da8305aadec3f035bb0f13c2))
* filename fixes to ignore files in routes ([c0b480c](https://github.com/cellajs/cella/commit/c0b480cbf6ea8a7b6f172e335a7f963b60587067))
* filename fixes to ignore files in routes ([c52a9cc](https://github.com/cellajs/cella/commit/c52a9cc20c73d5a79e42c23db5432be20a446aef))
* **query:** key canonical lists by home channel, replacing ances… ([#915](https://github.com/cellajs/cella/issues/915)) ([373510e](https://github.com/cellajs/cella/commit/373510e4c338627bdb86799a0da365be72659485))
* replace ambiguous jargon in comments with plain naming ([#903](https://github.com/cellajs/cella/issues/903)) ([4045677](https://github.com/cellajs/cella/commit/4045677a7cf827f12a12e2be03acfc2fae8d31a0))

## [0.4.1](https://github.com/cellajs/cella/compare/0.4.0...0.4.1) (2026-07-17)

### 🎉 New features

- add cdc-attachment load test ([723ae68](https://github.com/cellajs/cella/commit/723ae6802030824689a216df8e995a852673959f))
- sync lazy overhaul ([#902](https://github.com/cellajs/cella/issues/902)) ([7ffe773](https://github.com/cellajs/cella/commit/7ffe7730ccbfa0412927c7524781c438dd9114f7))

### 🐞 Bug fixes

- **backend:** key spam limiter per user with IP fallback ([#894](https://github.com/cellajs/cella/issues/894)) ([88ed049](https://github.com/cellajs/cella/commit/88ed04956861ce5674e7df9c143551a14d0c8ff0))
- bench fix due to same origin breaking it ([ff9740d](https://github.com/cellajs/cella/commit/ff9740d621093355004477ecb53966d03e4f693a))
- enforce rate limiter budgets, partman schema parity, session device grouping ([#901](https://github.com/cellajs/cella/issues/901)) ([5de16a1](https://github.com/cellajs/cella/commit/5de16a12128b72e973c019db7130b58177ade5d4))

### 🔧 Small improvements

- **backend:** source list total from channel counter, skip COUNT(*) on delta sync ([#896](https://github.com/cellajs/cella/issues/896)) ([fabd8f4](https://github.com/cellajs/cella/commit/fabd8f46edbe0056cfa419d4a9ccf9377a39769d))
- collect side-effect migrations into one combined folder ([#900](https://github.com/cellajs/cella/issues/900)) ([f583f0f](https://github.com/cellajs/cella/commit/f583f0f6f133a1e058fa9f39d5afdacbbf7888b2))
- densify self-evident comments in emails/bench/tests/scripts/mocks ([#893](https://github.com/cellajs/cella/issues/893)) ([84fa08d](https://github.com/cellajs/cella/commit/84fa08da84ab8b045f048c10294a52fa88ef7841))
- **frontend:** densify/remove comments where the code is self-evident ([#891](https://github.com/cellajs/cella/issues/891)) ([d578d91](https://github.com/cellajs/cella/commit/d578d9127741aac52a48f5af5499db3a62fc171f))
- move type ([717c880](https://github.com/cellajs/cella/commit/717c880496ceea52827176169f1dd60cd224039c))
- **permissions:** collapse row conditions to a name union ([#899](https://github.com/cellajs/cella/issues/899)) ([d218b69](https://github.com/cellajs/cella/commit/d218b6991ca4a88a88d3abfbbd88876b39be4318))
- replace ([34bd720](https://github.com/cellajs/cella/commit/34bd720f7c2e96d619ac1ea237c5f3b1f512514a))
- **types:** tighten entityType: string seams to named entity types ([#897](https://github.com/cellajs/cella/issues/897)) ([1923f30](https://github.com/cellajs/cella/commit/1923f30c850e378e1439af1a314f79535bbc4626))
- **types:** tighten role: string seams to EntityRole (+ unbreak main) ([#898](https://github.com/cellajs/cella/issues/898)) ([c7ed1c7](https://github.com/cellajs/cella/commit/c7ed1c71e2745197653442f078a3375879d43839))

### ⏪ Reverts

- batchToken and batchCache ([16ce523](https://github.com/cellajs/cella/commit/16ce523f28d6a81d2d77a98cf86a6a7164dd77fb))

## [0.4.0](https://github.com/cellajs/cella/compare/0.3.5...0.4.0) (2026-07-15)

### ⚠ BREAKING CHANGES

- large permission refactor ([#883](https://github.com/cellajs/cella/issues/883))

### 🎉 New features

- **docs:** derive page updatedAt from git (page + imported docs) ([#887](https://github.com/cellajs/cella/issues/887)) ([7064e0e](https://github.com/cellajs/cella/commit/7064e0ea577581c2d2e6285eab54159ff3119c60))
- **infra:** LB path-begin routes for same-origin migration (option A, phase 0+1) ([#880](https://github.com/cellajs/cella/issues/880)) ([7c5b2fd](https://github.com/cellajs/cella/commit/7c5b2fd47ef73f19a8ba38c4063eb50d1b2c1485))
- **permissions:** configuration-safe hazard fixes + public-read migration tooling ([#885](https://github.com/cellajs/cella/issues/885)) ([88161b7](https://github.com/cellajs/cella/commit/88161b7b58c3ea6195e8f72a7ba01cace5fbc9b3))
- same-origin phases 2+3 — url flip, cookie hardening, legacy-host redirects ([#881](https://github.com/cellajs/cella/issues/881)) ([5af3e56](https://github.com/cellajs/cella/commit/5af3e5606eb0a933f37ec677f3d8470c8d4e9ac1))

### 🐞 Bug fixes

- **auth:** preserve /api prefix in token links & add router not-found fallback ([#889](https://github.com/cellajs/cella/issues/889)) ([d64cc6a](https://github.com/cellajs/cella/commit/d64cc6a9cd61ec83c05874c2c6668faee9e642c0))
- fix sync engine diagram ([92a2db3](https://github.com/cellajs/cella/commit/92a2db347b396aabef347749880e1e7eb7868bdb))
- permission part one ([338a06c](https://github.com/cellajs/cella/commit/338a06c708ae73c1210e8e6f9e34fc59ebca0f83))

### 🔧 Small improvements

- code (comments) cleanup ([37c7d4f](https://github.com/cellajs/cella/commit/37c7d4fb2d9579d875a38243481185436af40bdc))
- densify comment blocks, drop decorative banners ([#888](https://github.com/cellajs/cella/issues/888)) ([625a32e](https://github.com/cellajs/cella/commit/625a32e44513cdb14f773aaf0dd1377a18c414fd))
- large permission refactor ([#883](https://github.com/cellajs/cella/issues/883)) ([6539f4f](https://github.com/cellajs/cella/commit/6539f4fd93203d29bdf6d627a23782b082970b5e))
- narrow over-wide `| undefined` types ([#886](https://github.com/cellajs/cella/issues/886)) ([240f003](https://github.com/cellajs/cella/commit/240f003df2766fcdcd36290f7c77e3ce0d7e032b))
- permissions ([cd99688](https://github.com/cellajs/cella/commit/cd9968813db042ac4c9c52e9cbce40436c11eb27))
- permissions ([55276a1](https://github.com/cellajs/cella/commit/55276a182086013b0770b8227194cb6279bcae10))
- remove parentRow and reduce footprint PermissionDecision ([b6dc3a0](https://github.com/cellajs/cella/commit/b6dc3a07e58d218150262574a243087b47910c74))
- rename ContextEntity → ChannelEntity ([26b539a](https://github.com/cellajs/cella/commit/26b539a37ea4fb13d7d9d029816c19dadfea559b))
- use [@see](https://github.com/see) / {[@link](https://github.com/link)} JSDoc tags for code references ([#890](https://github.com/cellajs/cella/issues/890)) ([31ae1b1](https://github.com/cellajs/cella/commit/31ae1b15e7c0968c4807f39750cb4302fce70f21))

## [0.3.5](https://github.com/cellajs/cella/compare/0.3.4...0.3.5) (2026-07-14)

### 🎉 New features

- **cdc:** identify the slot holder in slot-contention retry warnings ([#878](https://github.com/cellajs/cella/issues/878)) ([1690c77](https://github.com/cellajs/cella/commit/1690c77f3d4389304b5eb585efe3fbbbe5f2f5f6))
- entity grid enrichment — member previews, activity stamps, grid polish ([#877](https://github.com/cellajs/cella/issues/877)) ([9b36fe0](https://github.com/cellajs/cella/commit/9b36fe01db9e04acab6986944f636ddbb1a670e0))
- **infra:** projectcampus go-live upstreams - singleVM hardening, cert gates, state-bucket guardrails ([#879](https://github.com/cellajs/cella/issues/879)) ([518f6fe](https://github.com/cellajs/cella/commit/518f6fe2983028b5d7c7c6318d1f3528d294b439))
- permission feature additions for projectcampus ([#873](https://github.com/cellajs/cella/issues/873)) ([2bd01e7](https://github.com/cellajs/cella/commit/2bd01e7899945f9563539853712f7f0a41f26bfb))

### 🐞 Bug fixes

- mock iso date determinism ([6f5cde0](https://github.com/cellajs/cella/commit/6f5cde01a48f3e287351b7a29a2ce633591040fb))

### ⏪ Reverts

- ignore maintenances change (no-op ignoreChanges) ([#874](https://github.com/cellajs/cella/issues/874)) ([259d80c](https://github.com/cellajs/cella/commit/259d80cb6e761349a619e9dbce9a0a24375cc446))

## [0.3.4](https://github.com/cellajs/cella/compare/0.3.3...0.3.4) (2026-07-09)

### 🐞 Bug fixes

- ignore maintenances change ([2620872](https://github.com/cellajs/cella/commit/2620872acbd70364403c7cfef1ae1e116e517a43))

## [0.3.3](https://github.com/cellajs/cella/compare/0.3.2...0.3.3) (2026-07-09)

### 🐞 Bug fixes

- fix lockfile ([#870](https://github.com/cellajs/cella/issues/870)) ([36664c4](https://github.com/cellajs/cella/commit/36664c4ba35ebd5bb801ecc34278000adaae77f7))

## [0.3.2](https://github.com/cellajs/cella/compare/0.3.1...0.3.2) (2026-07-09)

### 🎉 New features

- docs search and ui improvements ([#867](https://github.com/cellajs/cella/issues/867)) ([f2e077a](https://github.com/cellajs/cella/commit/f2e077a37a68ad667758699c7134a95340d57b5a))

## [0.3.1](https://github.com/cellajs/cella/compare/0.3.0...0.3.1) (2026-07-08)

### 🎉 New features

- deploy improvements and fix for otel core override deploy ([#864](https://github.com/cellajs/cella/issues/864)) ([0370090](https://github.com/cellajs/cella/commit/0370090a81d3376b0393a3d2e76b2843135e99bf))

## [0.3.0](https://github.com/cellajs/cella/compare/0.2.2...0.3.0) (2026-07-08)

### ⚠ BREAKING CHANGES

- Worktree mdx pages instead of db model for pages ([#855](https://github.com/cellajs/cella/issues/855))

### 🎉 New features

- autolink repo file paths in docs inline code to GitHub ([#858](https://github.com/cellajs/cella/issues/858)) ([3a3b382](https://github.com/cellajs/cella/commit/3a3b3822309c0e1eace2aaed6ba863be322b59b2))
- deepest-non-null-ancestor context attribution + template-adapted tests ([7f6d940](https://github.com/cellajs/cella/commit/7f6d9402e2ffef0139871c47466c04f1046b8fde))
- app alignment ([ded27fb](https://github.com/cellajs/cella/commit/ded27fb10e183ab4696e5d9723b47b589d0f97f6))
- many improvements ([#862](https://github.com/cellajs/cella/issues/862)) ([6b1ca8f](https://github.com/cellajs/cella/commit/6b1ca8f33d7f6ab41e38ac022ec3bef7cc6ccd34))
- mdx consolidation ([#857](https://github.com/cellajs/cella/issues/857)) ([5e69279](https://github.com/cellajs/cella/commit/5e69279581d9e728e45ba57cd64eaf7df45fff2f))
- **permissions:** topology seam + wide-fixture kit for configuration-independent engine tests ([#861](https://github.com/cellajs/cella/issues/861)) ([d4c3de6](https://github.com/cellajs/cella/commit/d4c3de6e857479ec67915f92b61167cada1e36aa))
- Worktree mdx pages instead of db model for pages ([#855](https://github.com/cellajs/cella/issues/855)) ([d7af703](https://github.com/cellajs/cella/commit/d7af70330ec915ee3725ed9530e5e0e9476e995a))

### 🐞 Bug fixes

- docs imporvements ([049df07](https://github.com/cellajs/cella/commit/049df0719a5e7e07649f7a698494ffc8a9c1bf7d))
- omitted generated changes from page model removal ([91a4c10](https://github.com/cellajs/cella/commit/91a4c10fe392e261d2a398629c6b4ead9f0f590a))

### 🔧 Small improvements

- **cdc:** cleanup + typed wire contract + app-stream kind discriminant ([#859](https://github.com/cellajs/cella/issues/859)) ([4b2bf27](https://github.com/cellajs/cella/commit/4b2bf2716c421bd488d4780d3d3fe8c3b62f4ff9))
- consolidate service Dockerfiles into one multi-target file ([#851](https://github.com/cellajs/cella/issues/851)) ([0e055b4](https://github.com/cellajs/cella/commit/0e055b4b3bbb808139631f18b99b635e9cab4244))

### 📖 Documentation

- document the lens schema-evolution system ([c44cde2](https://github.com/cellajs/cella/commit/c44cde28e62b37d3115232ff9b29308b617f87d9))

## [0.2.2](https://github.com/cellajs/cella/compare/0.2.1...0.2.2) (2026-07-05)

### 🎉 New features

- encrypt TOTP secrets at rest ([#847](https://github.com/cellajs/cella/issues/847)) ([9f16d90](https://github.com/cellajs/cella/commit/9f16d90f929bd31e61a63a9d106e91ccb3c2944d))
- log refactor ([#848](https://github.com/cellajs/cella/issues/848)) ([ae1bfa3](https://github.com/cellajs/cella/commit/ae1bfa30b83868fa33bea34b7d7548733faa48f7))

### 🐞 Bug fixes

- type in yjs Dockerfile ([#843](https://github.com/cellajs/cella/issues/843)) ([f637c3e](https://github.com/cellajs/cella/commit/f637c3e1412b2e7077896951dc1f9adf3e53dbd6))

### 🔧 Small improvements

- infra audit ([#846](https://github.com/cellajs/cella/issues/846)) ([e8b85a0](https://github.com/cellajs/cella/commit/e8b85a0de59b8b42f631380366a9bb1ae45098bf))

## [0.2.1](https://github.com/cellajs/cella/compare/0.2.0...0.2.1) (2026-07-04)

### 🐞 Bug fixes

- otel versioning mismatch ([#841](https://github.com/cellajs/cella/issues/841)) ([79ca53f](https://github.com/cellajs/cella/commit/79ca53f98875e55fa3c4cd95d95b4d868022efd1))

## [0.2.0](https://github.com/cellajs/cella/compare/0.1.1...0.2.0) (2026-07-04)

### ⚠ BREAKING CHANGES

- cella cli moved to an npm package ([#840](https://github.com/cellajs/cella/issues/840))

### 🎉 New features

- cella cli more informative during analyze ([#839](https://github.com/cellajs/cella/issues/839)) ([f8d4cd3](https://github.com/cellajs/cella/commit/f8d4cd34b78773416d4d270b6e42f5fc4d50d842))
- cella cli moved to an npm package ([#840](https://github.com/cellajs/cella/issues/840)) ([8614d6a](https://github.com/cellajs/cella/commit/8614d6a42a40e89ec86778d2c208c5280686491e))
- cella cli sync rerun ([#836](https://github.com/cellajs/cella/issues/836)) ([b3bb81d](https://github.com/cellajs/cella/commit/b3bb81dc31aef45a732ede7f13e2a9eb22f82b1c))
- cli should make sure main is up to date before syncing ([16e45c1](https://github.com/cellajs/cella/commit/16e45c1365faf597f4904d065783719bc325ee5a))
- **cli:** add release workflow ([#835](https://github.com/cellajs/cella/issues/835)) ([7ab5dff](https://github.com/cellajs/cella/commit/7ab5dff67ad0bb8f7bb3a368a43361e1996b0dc0))
- dont show analyze/sync in cella itself ([380bd41](https://github.com/cellajs/cella/commit/380bd419b1e9148c78ddd2c7599fdf5c521dd39d))
- idempotent cella cli sync ([0d774ea](https://github.com/cellajs/cella/commit/0d774ea3797a6e14ab5adf8ee7ac5964d314e3e0))
- **infra:** wire appConfig.singleVM into the deploy layer ([#833](https://github.com/cellajs/cella/issues/833)) ([267c698](https://github.com/cellajs/cella/commit/267c698e42e698bf988e63276a6cb97057c53703))
- restage on resume cella sync ([#838](https://github.com/cellajs/cella/issues/838)) ([80e2a86](https://github.com/cellajs/cella/commit/80e2a86880dc395c192b365f376abd88aca718e5))
- simplify db maintenance logic ([c5a1970](https://github.com/cellajs/cella/commit/c5a1970dca2d94dcd75b274ac8f6b9fc26f0c6b0))

### 🐞 Bug fixes

- cella sync should trust manifest.json ([204dd2a](https://github.com/cellajs/cella/commit/204dd2aaee196aec030cbd0a3d09b7f99505b48e))
- properly clean up test-db-config ([#834](https://github.com/cellajs/cella/issues/834)) ([5d3edbc](https://github.com/cellajs/cella/commit/5d3edbc00843471ef39f2403ad8faaf63eec5c18))

## [0.1.1](https://github.com/cellajs/cella/compare/0.1.0...0.1.1) (2026-07-01)

### 🐞 Bug fixes

- ci and create-cella fixes ([#830](https://github.com/cellajs/cella/issues/830)) ([5cd1dbd](https://github.com/cellajs/cella/commit/5cd1dbd4859972e0cec0cb68fc501f05a8e8d280))
- **ci:** resolve scaffold dir via $RUNNER_TEMP in template-drift ([#829](https://github.com/cellajs/cella/issues/829)) ([5e1ec97](https://github.com/cellajs/cella/commit/5e1ec9793677a425b838ae87035680c126c5cf7a))

## [0.1.0](https://github.com/cellajs/cella/compare/0.0.2...0.1.0) (2026-07-01)

### ⚠ BREAKING CHANGES

- **create-cella:** drop auto-install and shell access ([#821](https://github.com/cellajs/cella/issues/821))

### 🎉 New features

- **create-cella:** drop auto-install and shell access ([#821](https://github.com/cellajs/cella/issues/821)) ([3b3bdb6](https://github.com/cellajs/cella/commit/3b3bdb61a57a8d6a7a4dfd08aa1b314630eec1e4))

### 🐞 Bug fixes

- allow production deploy from release tag ref ([#812](https://github.com/cellajs/cella/issues/812)) ([169883b](https://github.com/cellajs/cella/commit/169883b1742ac3dde6f84ff7532a6bf5a78841cd))
- pin protobufjs to patched 8.x to clear high-severity audit advisories ([#814](https://github.com/cellajs/cella/issues/814)) ([f3aa942](https://github.com/cellajs/cella/commit/f3aa9424116f80ffdb955b7b650c2992b718d79f))

### 🔧 Small improvements

- cli sync config simplification ([#825](https://github.com/cellajs/cella/issues/825)) ([73be0e0](https://github.com/cellajs/cella/commit/73be0e0e62a2a239b74a23eaef36117e32f1a3ba))
- **create-cella:** replace git binary with isomorphic-git ([#820](https://github.com/cellajs/cella/issues/820)) ([12ce6dc](https://github.com/cellajs/cella/commit/12ce6dc0b4ba2a46b3bbfd5ac53731b24a016b1e))

### 📖 Documentation

- align create-cella docs with no-shell scaffolding ([#822](https://github.com/cellajs/cella/issues/822)) ([f1117be](https://github.com/cellajs/cella/commit/f1117bead5b9ecd0af5516c72225900cc8cd72e5))

## [0.0.2](https://github.com/cellajs/cella/compare/0.0.1...0.0.2) (2026-06-30)

### 🎉 New features

- prepare cella for release ([41ba9dc](https://github.com/cellajs/cella/commit/41ba9dc7da9c90d8b3aeea9966873e4f486e113a))
- prune deployments in gh action finale ([#810](https://github.com/cellajs/cella/issues/810)) ([721143b](https://github.com/cellajs/cella/commit/721143bde659569786b57ba0d113956b4b56b0d5))
- unified idb instance per user for local app cache ([671edbf](https://github.com/cellajs/cella/commit/671edbf1a875beb3b282d03b9fdf028f3439efc5))

### 🐞 Bug fixes

- **create-cella:** singleVM missing from default config placeholder ([6f5e680](https://github.com/cellajs/cella/commit/6f5e6809d3c8ab34c6ff0b52c020854e5a4fe3e5))
- deploy failed due to symlinks, improve diagnosis ([447c5b2](https://github.com/cellajs/cella/commit/447c5b2f8a1603ae8c00b9bd6f97d2bc61966f15))
- dockerfile needs to include cdc and yjs to pass when singleVM is true, removed no-op dockerignore ([fec9ab4](https://github.com/cellajs/cella/commit/fec9ab406d440ff7fa66b66ed99ece1d06ab7557))
- get rid of pnpm catalog mess ([bc69a3c](https://github.com/cellajs/cella/commit/bc69a3c6ed7c726e12b76fda32cd712514ebba7c))
