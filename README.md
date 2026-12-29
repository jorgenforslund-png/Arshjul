# Årshjulet – delad Netlify-version 1.11

Den här versionen använder Netlify Functions och Netlify Blobs så att alla som öppnar samma Netlify-adress arbetar med samma aktiviteter, typer, ansvariga och inställningar.

## Publicera

Den rekommenderade vägen är att lägga projektmappen i ett GitHub-arkiv och välja **Add new project → Import an existing project** i Netlify. Netlify läser `netlify.toml`, installerar beroendena och publicerar appen automatiskt.

Alternativt kan projektet publiceras med Netlify CLI:

1. Installera Node.js.
2. Kör `npm install` i projektmappen.
3. Kör `npx netlify login`.
4. Kör `npx netlify init` första gången.
5. Kör `npx netlify deploy --build --prod`.

Vanlig statisk drag-och-släpp-publicering ska inte användas eftersom appen innehåller en serverfunktion.

## Gemensam data och uppdateringar

- Produktionsdatan ligger i den site-övergripande Blob-butiken `arshjulet-v2` och följer därför med mellan nya driftsättningar.
- Varje skrivning använder ETag-kontroll. En äldre flik kan inte skriva över en nyare ändring utan konfliktvarning.
- De senaste 100 versionerna sparas automatiskt som säkerhetskopior.
- Dataformatet har `schemaVersion` och migreras till aktuell struktur när det läses eller sparas.
- Appen kontrollerar var 20:e sekund om någon annan har gjort ändringar.
- Produktionsdriftsättningen använder produktionsdata. Deploy previews och lokal utveckling får automatiskt en separat kopia och kan därför inte skriva över teamets riktiga data.
- Automatiskt skapade upprepningar som infaller på lördag eller söndag flyttas till följande måndag. När användaren själv drar endast ett tillfälle till en helg tillåts placeringen och aktivitetskortet markeras med röd ram.
- Färginställningen styr den stora bakgrunden utanför årshjulet. Årshjulets egen kant förblir neutral.
- Samtidiga ändringar i olika aktiviteter slås samman automatiskt. Om två användare ändrar samma aktivitet visas båda versionerna och användaren väljer vilken som ska behållas.
- En lokal konfliktsäkerhetskopia kan återställas från kugghjulsmenyn.
- Sammanhängande flerdagarsaktiviteter har start- och slutdatum, räknas som en aktivitet och visas som vanliga aktivitetskort med datumintervall, antal dagar och ansvarig. En färgmarkering i nederkanten visar periodens faktiska längd. Korten kan dras till ett nytt datum medan periodens längd och eventuella helgdagar behålls.
- En uppdateringslogg i kugghjulsmenyn visar alla versioner med den senaste högst upp. Vid nya releaser läggs en kort sammanfattning först i listan `CHANGELOG`.

## Åtkomst

Årshjulet skyddas av ett gemensamt lösenord som kontrolleras i serverfunktionen. Alla som har lösenordet kan läsa och ändra innehållet, inklusive mejladresserna. Utan `APP_PASSWORD` (minst 12 tecken) lämnar appen inte ut någon data. Lösenordet sparas i webbläsaren tills man väljer **Logga ut** under kugghjulet.

## E-postpåminnelser

Varje ansvarig kan ha upp till 20 mejladresser. Funktionen `reminders` körs varje morgon (07:00 UTC) och mejlar via Resend:

- tre dagar före aktivitetens start, på fredagen om den dagen är en helg
- vid nästa körning om aktiviteten läggs in med kortare varsel, dock aldrig på eller efter startdagen
- en gång per aktivitet, datum och mottagare (flyttas aktiviteten går en ny påminnelse)
- för flerdagarsaktiviteter och perioder bara före start

Miljövariabler i Netlify (ändringar kräver ny driftsättning):

| Variabel | Innehåll |
|---|---|
| `APP_PASSWORD` | Gemensamt lösenord, minst 12 tecken |
| `RESEND_API_KEY` | API-nyckel från Resend med rätt att skicka |
| `MAIL_FROM` | Avsändare på en domän som är verifierad i Resend, t.ex. `Årshjulet <arshjulet@example.com>` |
| `MAIL_REPLY_TO` | Valfri svarsadress |

Saknas `RESEND_API_KEY` eller `MAIL_FROM` skickas inga mejl. Schemalagda funktioner körs inte på förhandsvisningar.

## Lagring

Från 1.9 ligger datan i butiken `arshjulet-v2`. Den kopieras automatiskt från `arshjulet-shared` vid första läsningen. Den gamla butiken lämnas orörd, så en återgång till 1.8 visar datan som den såg ut vid flytten.

## Lokal testning

Kör `npm install` och sedan `npm run dev`. Netlify CLI startar både webbsidan, serverfunktionen och en lokal Blob-miljö.
