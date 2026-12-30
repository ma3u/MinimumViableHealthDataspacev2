---
source: docs/klarbefund/user-guide.md
sourceHash: 1a696fdfc48df41ef9d6a517a971f2d84b87bfb89f94a2c7f0c7234a085cf0ab
language: nl
summary: "De app zoals iemand die gebruikt, scherm voor scherm met schermafbeeldingen: een uitslag invoeren, een waarde met het papier vergelijken, trends, toestemmingen, verbinden met de EHDS, exports en uw rechten op uw gegevens."
---

# Gebruikershandleiding van Klarbefund

Klarbefund maakt van een papieren laboratoriumrapport waarden die u kunt lezen, kunt vergelijken met
het papier en in de loop van de tijd kunt volgen. Alles draait op de telefoon: het scannen, het
uitlezen, het coderen, de opslag en de exports. Er is geen account nodig, en
niets verlaat het apparaat tenzij u het verstuurt.

Deze handleiding loopt de app door zoals iemand hem gebruikt, taak voor taak. De
ontwikkelkant (bouwen, testen, het gedeelde woordenboek, de indeling van de opslag) staat in de
[ontwikkelaarshandleiding](developer-guide.md). Het werk wordt bijgehouden in
[issue #186](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/186).

Elke schermafbeelding in deze handleiding toont verzonnen gegevens. Het laboratorium, de
praktijk, de patiënt en elk getal komen uit de eigen fictieve
ontwikkeldataset van de app, zodat een schermafbeelding kan worden gepubliceerd zonder dat er ooit een echt rapport
bij betrokken was. Hoe ze worden gemaakt, staat aan het
[einde van deze handleiding](#hoe-deze-schermafbeeldingen-worden-gemaakt).

| Naam van de app  | Klarbefund, in het Engels en het Duits                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Draait op        | iPhone, iOS 26 of later                                                                                                          |
| Verkrijgbaar via | [Openbare TestFlight-bèta](https://testflight.apple.com/join/ssADSXX6), 200 plaatsen                                             |
| Website          | [klarbefund.mabu.red](https://klarbefund.mabu.red/): Klarbefund voor iPhone en Mac op één pagina (Engelstalig)                   |
| Talen            | Engels en Duits, volgens de taal van de telefoon                                                                                 |
| Broncode         | [`apps/ios/`](https://github.com/ma3u/relate-hackathon-team/tree/main/apps/ios)                                                  |
| Privacy          | [Privacybeleid](https://ma3u.github.io/MinimumViableHealthDataspacev2/meinbefund/privacy.html)                                   |
| Geen             | medisch hulpmiddel: de app legt uit wat een meting is en beoordeelt nooit een waarde ([zie hieronder](#geen-medisch-hulpmiddel)) |

## Aan de slag

1. Open op de iPhone de [TestFlight-link](https://testflight.apple.com/join/ssADSXX6).
   [TestFlight](https://developer.apple.com/testflight/) installeert zichzelf eerst als het ontbreekt en biedt daarna Klarbefund aan.
2. Open Klarbefund. Er is geen registratie en geen account: de app is klaar voor
   de eerste scan.
3. Bij de eerste scan vraagt iOS om toegang tot de camera. De app gebruikt die alleen voor
   de pagina’s van een rapport en voor de QR-code die de app aan uw dossier koppelt;
   de foto’s blijven op de telefoon.

**De vergrendeling.** Standaard vraagt de app om [Face ID](https://developer.apple.com/documentation/localauthentication), Touch ID of de toegangscode
telkens wanneer hij op de voorgrond komt, zodat uw resultaten niet zichtbaar zijn voor
wie de ontgrendelde telefoon vasthoudt. De schakelaar staat onder **Analyseaanbieder**
in het menu **⋯**, sectie **Bescherming**. Een telefoon zonder toegangscode heeft
niets om naar te vragen, en de vergrendeling opent dan vanzelf ([ADR-060](../ADRs/ADR-060-the-app-locks-with-face-id-and-answers-pinning-and-jailbreak-detection.md)).

## Uw rapporten

<img src="img/list.png" width="300" alt="De lijst met rapporten, één regel per rapport met laboratorium, datum, aantal waarden en een herkomstbadge">

Het startscherm toont elk rapport, het nieuwste eerst: de titel, het laboratorium,
de praktijk of het apparaat waar het vandaan komt, de datum van afname en hoeveel waarden
er zijn uitgelezen. **1 te controleren** markeert een rapport met een waarde die u nog niet
met het papier hebt vergeleken.

De gekleurde badge is de **herkomst** van het rapport, en die is belangrijker dan
hij lijkt. **Door het lab uitgegeven, definitief** betekent dat de waarden uit een pdf kwamen die
de eigen tekst van het laboratorium bevatte, zodat er niets is geraden. **Gescand, voorlopig**
betekent dat de waarden van een foto zijn gelezen, van een papieren blad of van
het scherm van een apparaat, en een foto kan verkeerd worden gelezen. Een waarde blijft voorlopig
totdat u deze met het origineel hebt vergeleken.

Bovenaan de lijst staat wat bij het bekijken van uw rapporten hoort: **Trends**,
**Mijn EHDS-dossier** met de status van uw verbinding, en **Mogelijke
duplicaten** wanneer twee rapporten op hetzelfde rapport lijken. De knop **+** start
een scan, een import of **Eerdere metingen** die met de hand worden ingevoerd. De knop **⋯**
bevat de instellingen en uw rechten op uw gegevens, in drie groepen: _Over
u_ (profiel, referentiewaarden), _Privacy en delen_ (toestemmingen, gezondheidsgraaf, export naar uw Mac, analyseaanbieder, privacy en veiligheid) en _Uw gegevens_ (exporteren, verwijderen en, onder
_Onderzoek en ondersteuning_, de OMOP-export en de diagnostiek).

## Een rapport toevoegen

Er zijn drie manieren, en het document bepaalt wat de waarden ervan waard zijn.

- **Rapport scannen** opent de camera voor een papieren rapport. De app vindt de randen van de
  pagina, leest de tabel op het apparaat uit en bewaart de pagina’s als pdf naast
  de waarden. Rapporten van meerdere pagina’s zijn geen probleem.
- **Een pdf of foto importeren** neemt een bestand over dat uw laboratorium of portaal u heeft gegeven. Als
  de pdf de eigen tekstlaag van het laboratorium bevat, worden de waarden als
  definitief gemarkeerd; een pdf die alleen een afbeelding is, gaat net als een scan door de tekstherkenning.
- **Importeren uit Foto’s** neemt foto’s over die al op de telefoon staan, tot twaalf
  tegelijk.

De app leest meer dan laboratoriumbladen. Een **24-uursbloeddrukmeting**,
een **rust- of inspannings-ecg**, een **Holterverslag**, een
**spirometrie**, een **lactaattest**, een **CGM-glucoseprofiel**, een **DXA-scan**
en een **analyse van het darmmicrobioom** hebben elk een eigen lezer, zodat de waarden die een
praktijk op die bladen afdrukt, met de juiste codes en eenheden binnenkomen.

Een **lichaamsanalyseweegschaal** die in een sportschool is gefotografeerd, wordt herkend als wat hij
is: een dashboard, geen rapport. De app leest de meetwaarde, de huidige waarde en
de datum die de weegschaal toont, en waar de weegschaal een geschiedenis weergeeft, meet hij de
punten in de grafiek op en markeert die waarden als schattingen. De eigen
oordelen van de weegschaal (“Normaal”, “Laag”) worden genegeerd; het zijn de bereiken van de fabrikant, niet
die van een richtlijn.

Voordat er iets wordt opgeslagen, toont de app wat hij heeft gelezen en vraagt u de
laboratoriumdatum te bevestigen die hij op het blad heeft gevonden. Een rapport dat lijkt op een rapport dat u
al hebt, wordt aangegeven; **Mogelijke duplicaten**, bovenaan de lijst,
verschijnt zodra twee opgeslagen rapporten op hetzelfde rapport lijken.

## Een rapport controleren, waarde voor waarde

<img src="img/detail.png" width="300" alt="Een rapport: het laboratorium, de data en het rapportnummer gelezen van het blad, daarna elke waarde met haar LOINC-code, het afgedrukte bereik, pagina en regel, en het gepubliceerde bereik">

Bovenaan een rapport staat wat de app uit de kop van het blad heeft gelezen: het
laboratorium, de datum van afname, de datum waarop het rapport is uitgegeven, het
rapportnummer en een link naar de originele pagina’s.

Daarna volgt elke meting, en onder elke meting de vier dingen die haar
controleerbaar maken:

- **de LOINC-code** waaraan ze is gekoppeld, zodat de waarde in
  elk systeem waarnaar ze wordt geëxporteerd hetzelfde betekent. De eenheid bepaalt de code, nooit de naam:
  lipoproteïne(a) in mg/dL en in nmol/L zijn verschillende metingen met
  verschillende codes. Een grootheid die LOINC niet codeert, zegt dat ronduit in plaats van
  een code te tonen die ongeveer past, en een organisme uit een ontlastingsonderzoek toont in plaats daarvan zijn
  [NCBI Taxonomy](https://www.ncbi.nlm.nih.gov/taxonomy)-id, omdat LOINC tests benoemt en geen organismen;
- **het referentiebereik dat uw laboratorium heeft afgedrukt**, precies zoals afgedrukt, nooit
  genormaliseerd;
- **de pagina en de regel** waarvan ze is gelezen, zodat elk getal kan worden vergeleken
  met het papier dat voor u ligt;
- **het gepubliceerde bereik**, waar een richtlijn of een genoemde studie er een vermeldt ([ADR-039](../ADRs/ADR-039-published-reference-ranges.md)), met
  woorden en een symbool naast de kleur: “binnen het optimale bereik”, “buiten
  het optimale bereik”, “buiten het richtlijnbereik”. Dit is een vergelijking met een
  getal dat iemand heeft gepubliceerd. Het is geen bevinding.

**Vergelijken met het papier.** Tik op een waarde om de naam, het getal of de
eenheid te corrigeren; de correctie wordt bewaard naast wat de tekstherkenning heeft gelezen, zodat het papieren spoor
blijft bestaan. **Alle waarden als gecontroleerd markeren** zet de waarden van het rapport van
voorlopig naar gecontroleerd zodra u ze hebt vergeleken. Een rapport met waarden
die nog moeten worden gecontroleerd, draagt in de lijst **te controleren**.

Onder de herkende waarden staan twee lijsten die de app nooit verbergt: de regels die
op metingen leken maar met niets in het woordenboek overeenkwamen, en de regels
die helemaal niet konden worden gelezen. Een regel die stilletjes verdween, zou
niet te onderscheiden zijn van een regel die nooit is afgedrukt, dus verdwijnt er geen enkele regel.
**Ontbrekende waarden melden** in het menu van het rapport stuurt de ontwikkelaars de
labels van zulke regels, nooit de waarden, zodat het woordenboek kan groeien.

De deelknop biedt de exports aan die verderop worden beschreven. Via het menu kunt u
het rapport opnieuw laten lezen met de huidige versie van de lezer, het papier opnieuw scannen,
de naam en het laboratorium bewerken, de diagnostiek exporteren of het rapport verwijderen.

## De originele pagina’s

<img src="img/scan.png" width="300" alt="De opgeslagen pagina’s van een rapport, weergegeven zoals gescand">

Elk rapport bewaart zijn pagina’s, als één pdf, versleuteld zoals de waarden. **Originele
scan** toont ze opnieuw, zodat de bron altijd maar één tik van het uitgelezen resultaat verwijderd is.

## Trends

<img src="img/trends.png" width="300" alt="Het trendscherm: één grafiek per meting, gerangschikt naar hoe ver de laatste waarde van haar bereik af ligt">

**Trends** tekent één grafiek per meting over alle rapporten heen, gerangschikt naar
wat het verst van zijn bereik af ligt. De filters beperken het tot wat ertoe doet: alleen
analyten die meer dan eens zijn gemeten, of alleen die buiten een bereik.

Elke grafiek vermeldt wat ze toont. Elk soort bewijs heeft een eigen vorm:
een cirkel kwam uit het eigen bestand van een laboratorium, een ruit is van een
foto gelezen en is voorlopig, en een driehoek is door u ingevoerd of afkomstig van
een apparaat. Een legenda onder elke grafiek die ze combineert, benoemt elke vorm in
woorden, zodat niets afhangt van kleur of van het aantikken van een punt. De groene band is
het gepubliceerde optimale bereik waar dat bestaat; voor al het andere is de getekende band
het bereik dat uw eigen laboratorium heeft afgedrukt, in een eigen kleur en als
zodanig benoemd. Onder de grafiek staat elk punt vermeld met de datum, de herkomst
en het rapport waartoe het behoort, en tikken op een punt opent dat rapport.

Een zin onder elke grafiek zegt **wat de meting is**: een definitie van
de test, in het Engels of het Duits. Het is nooit een interpretatie van uw eigen waarde.

Onderaan leest **Trends uit [Apple Health](https://developer.apple.com/documentation/healthkit) tonen** uw rusthartslag,
hartslagvariabiliteit, stappen en gewicht, nadat eenmaal om
toestemming is gevraagd. Ze verschijnen in een eigen sectie, **Van uw apparaten**, als grijze
stippellijnen van weekgemiddelden over dezelfde maanden als uw rapporten, met een dunne
blauwe lijn op de dag van elk rapport, zodat de twee naast elkaar kunnen worden gelezen.
Ze worden nooit als labwaarde getekend: geen bereik, geen vergelijking, geen kleur die
iets betekent, en ze gaan in geen enkele export mee. De app leest ze zolang het
scherm open is, schrijft niets naar Gezondheid en bewaart geen kopie.

## Referentiewaarden

<img src="img/reference.png" width="300" alt="Referentiewaarden: één kaart per meting met de drempel uit de richtlijn en het optimale bereik per eenheid, elk met de bron">

**Referentiewaarden** is de tabel achter de bereiken. Eén kaart per meting,
één regel per eenheid, twee kolommen: **Richtlijn**, de drempel die een richtlijnorganisatie
voor volwassenen vaststelt, en **Optimaal**, het bereik met het laagste risico dat dezelfde bron
noemt. Elke kaart noemt haar bron en linkt ernaar; waar een bron
onderscheid maakt naar risicoklasse of leeftijd, vermeldt de kaart dat en laat de keuze van de
klasse over aan een clinicus.

Een meting zonder citeerbare bron ontbreekt gewoon. Dat is het verschil
met de longevity-tabellen waarop dit scherm is gebaseerd, die getallen noemen
die niemand kan controleren. Het categoriemenu beperkt de lijst tot één panel, en als u
uw geslacht in het profiel instelt, worden de bereiken toegevoegd die per geslacht verschillen.

## Profiel en eerdere metingen

<img src="img/profile.png" width="300" alt="Het profiel: geslacht, geboortedatum en lengte, daarna tailleomtrek, gewicht en visceraal vet met de datum van elke meting"> <img src="img/history.png" width="300" alt="Eerdere metingen: één datum per regel met de tailleomtrek en het gewicht die op die dag zijn gemeten">

Het **profiel** bevat geslacht, geboortedatum en lengte, die alleen worden gebruikt om de
gepubliceerde bereiken te kiezen die op u van toepassing zijn, en de lichaamsmaten: tailleomtrek, gewicht
en visceraal vet. Elke meting bewaart haar eigen datum en vermeldt waar ze vandaan
komt. Een waarde die van de foto van een weegschaal is gelezen, is als zodanig gelabeld; een waarde die u intypt,
is gelabeld als door u ingevoerd.

**Eerdere metingen**, in het menu **+**, dient om bij te werken: één datum per regel, met alles
wat u die dag hebt gemeten. Bij het opslaan wordt elke datum als een eigen rapport bewaard, gemarkeerd als
door u ingevoerd, en worden de BMI en de taille-lengteverhouding berekend op basis van de
lengte in het profiel. Ze komen in de trends en de exports terecht via dezelfde
weg als de waarden van een laboratorium.

## Vragen wat een waarde is

<img src="img/consent.png" width="300" alt="Versturen voor analyse: de te versturen waarden, elk met haar code, een vermelding dat ze op deze iPhone blijven, en de vraag"> <img src="img/settings.png" width="300" alt="Analyseaanbieder: de Face ID-vergrendeling, daarna op deze iPhone, de Klarbefund-dienst, uw eigen Azure OpenAI of uw eigen Anthropic-sleutel">

U kunt de app vragen een reeks waarden uit te leggen. Standaard antwoordt het model op de
iPhone, zodat de vraag helemaal geen netwerk bereikt.

Als u liever een dienst gebruikt, kiest u de waarden, ziet u ze vermeld met
hun codes en bevestigt u voordat er iets wordt verstuurd. Alleen die waarden en uw
vraag worden verzonden. Uw naam, geboortedatum en verzekeringsnummer worden nooit
verstuurd, omdat de app ze niet bewaart; ze kunnen op de gescande
pagina staan, die op de telefoon blijft. Welke aanbieder wordt gebruikt, wordt vóór het versturen op het
scherm vermeld.

**Analyseaanbieder** in het menu bepaalt waar een antwoord vandaan komt: van deze
iPhone, van de Klarbefund-dienst in de EU (standaard [Azure OpenAI in de EU-datazone](https://learn.microsoft.com/en-us/azure/ai-foundry/openai/how-to/deployment-types#data-zone-standard)), of van uw eigen Azure OpenAI-resource of
Anthropic-sleutel. Met uw eigen dienst praat de telefoon er rechtstreeks mee, en
noch de sleutel noch de waarden bereiken de aanbieder van deze app ([ADR-034](../ADRs/ADR-034-claude-workload-identity-federation.md), [ADR-035](../ADRs/ADR-035-inference-provider-residency-and-quota.md)). Hetzelfde
scherm bevat de schakelaar **Bescherming** voor de Face ID-vergrendeling.

## Toestemmingen

<img src="img/consents.png" width="300" alt="Toestemmingen: deelname aan een studie, het bezwaar tegen de ePA en gebruik voor een register, elk met een eigen status, houder, datum en knop">

**Toestemmingen**, in het menu, houdt uw eigen registratie bij van drie beslissingen die
gemakkelijk te verwarren zijn en nooit één schakelaar mogen zijn:

- **Deelname aan een studie**, uw toestemming voor een studie, bewaard door het studiecentrum;
- **Elektronisch patiëntendossier (ePA)**, een [_bezwaar_](https://www.gesetze-im-internet.de/sgb_5/__342.html), omdat de ePA bestaat
  tenzij u bij uw zorgverzekeraar bezwaar maakt;
- **Gebruik voor registers en onderzoek**, uw toestemming dat een register of een onderzoeksdatabank
  uw waarden gebruikt.

Elk heeft een eigen status, datum, houder en knop, en het wijzigen van de ene
wijzigt nooit een andere. Bij intrekking blijft de eerdere toestemming in de geschiedenis staan, zodat u
nog steeds kunt laten zien wanneer u die gaf. De app licht niemand in: om er een te geven of in te trekken,
neemt u contact op met wie haar bewaart. Twee plaatsen gebruiken de registratie. **Exporteren voor onderzoek**
vraagt eenmaal vóór het exporteren als er geen toestemming voor een register is vastgelegd, en **Delen
voor mijn arts** herinnert u eraan, als u een bezwaar tegen de ePA hebt vastgelegd, dat er
geen ePA is om naar te uploaden zolang dat bezwaar geldt.

## Verbinden met EHDS

<img src="img/connect.png" width="300" alt="Verbinden met EHDS: een account aanmaken, inloggen met een account of verbinden via een QR-code vanaf het patiëntenscherm">

**Mijn EHDS-dossier**, bovenaan de lijst, toont of de app verbonden is
en gegevens verstuurt, en opent **Verbinden met EHDS**, waarmee de app wordt gekoppeld aan uw dossier in de
demohub van de [Europese ruimte voor gezondheidsgegevens](https://eur-lex.europa.eu/eli/reg/2025/327/oj/eng), zodat hij het kan lezen en, als u daartoe besluit,
kan aanvullen. Er zijn drie manieren om toegang te krijgen, en op de telefoon wordt geen wachtwoord in een webpagina
getypt:

- **Een EHDS-account aanmaken** maakt een account met een eigen, leeg dossier aan op
  de demohub en koppelt de telefoon eraan. U krijgt een gebruikersnaam en wachtwoord
  om ook op de website in te loggen. [Apple bevestigt](https://developer.apple.com/documentation/devicecheck/establishing-your-app-s-integrity) aan de hub dat het verzoek
  afkomstig is van de echte app op een echt apparaat, en daarom
  kan een simulator dit niet ([ADR-054](../ADRs/ADR-054-klarbefund-creates-a-sandbox-account-with-app-attest.md)).
- **Inloggen met een EHDS-account** dat u al hebt.
- **Verbinden via QR-code** ([OAuth device grant](https://www.rfc-editor.org/rfc/rfc8628), [ADR-049](../ADRs/ADR-049-klarbefund-connects-by-device-grant.md)), vanaf het patiëntenscherm op een computer:
  1. Open op de computer het patiëntenscherm (de app toont het adres, om te
     kopiëren, te delen of te openen) en log in als patiënt. Kies **QR-code tonen**.
  2. In de app **QR-code scannen**. Op de computer opent **Keur goed op deze
     computer** de toestemmingspagina van [Keycloak](https://www.keycloak.org/docs/latest/server_admin/#device-authorization-grant); controleer of de code die daar wordt getoond,
     dezelfde is als die de app toont, en keur goed.
  3. De app vermeldt met welk account hij verbinding heeft gemaakt en vraagt **Is dit uw
     account?** Een code die iemand anders u heeft laten zien, zou de telefoon met
     diens account verbinden; als de naam dus niet de uwe is, kiest u **Ik niet,
     ontkoppelen**.

Na het verbinden toont **Mijn EHDS-dossier tonen** wat de hub over u bewaart:
metingen met hun afgedrukte bereiken en data, rapporten, vaccinaties en
het medicatieoverzicht ([ADR-059](../ADRs/ADR-059-the-record-holds-reports-vaccinations-and-the-medication-plan.md)). Op de demohub is elk dossier synthetisch, en het
scherm vermeldt dat. Het dossier wordt gelezen wanneer u het opent, nergens bewaard en nooit
vermengd met uw gescande rapporten.

Twee schakelaars bepalen wat de andere kant op gaat, en beide staan uit totdat u
ze inschakelt:

- **Mijn rapporten naar mijn EHDS-dossier sturen**: zolang deze aan staat, gaat elk rapport dat u
  scant of opnieuw laat lezen naar uw eigen dossier, als voorlopige waarden die gemarkeerd zijn als
  gelezen uit een scan. Waarden zonder LOINC-code blijven op de telefoon.
- **Mijn apparaattrends naar mijn EHDS-dossier sturen**: de weekgemiddelden uit Apple
  Health die het scherm Trends toont, nooit een enkele dag of een enkele
  meting; elke synchronisatie vervangt de vorige ([ADR-057](../ADRs/ADR-057-klarbefund-sends-weekly-device-means.md)).

Als u een van beide uitschakelt, stopt het verdere versturen; wat is verstuurd, blijft in het dossier
totdat u het account verwijdert. **Ontkoppelen** staat in de app en op het patiëntenscherm,
waar elke gekoppelde telefoon wordt vermeld. Op een telefoon die zelf het patiëntenscherm
toont, doet **Openen in Klarbefund** hetzelfde als de QR-code, en ook de
camera-app van de iPhone opent Klarbefund via de code. De code werkt één keer,
gedurende twee minuten.

### Uw EUDI Wallet, als u er een wilt

Een EUDI Wallet is optioneel. Klarbefund en de hub werken met alleen een gebruikersnaam en
wachtwoord. Een wallet voegt een tweede manier toe om op de website in te loggen: d-you,
de Duitse EUDI Wallet, of elke andere gecertificeerde wallet, bewijst wie u bent met
uw [PID](https://eu-digital-identity-wallet.github.io/eudi-doc-architecture-and-reference-framework/latest/) (uw digitale identiteitskaart) in plaats van met een wachtwoord.
d-you wordt [begin januari 2027 voor iedereen gelanceerd](https://www.bundesregierung.de/breg-de/aktuelles/digital-wallet-2452384). Tot dan is de
hub als vertrouwende partij geregistreerd in de sandbox van SPRIND; de stappen
hieronder werken dus met de test-wallet-app van d-you uit die sandbox, nog niet
met de openbare d-you ([ADR-065](../ADRs/ADR-065-the-eudi-wallet-sign-in-identifies-the-person.md), [ADR-066](../ADRs/ADR-066-the-hub-runs-its-own-eudi-verifier-behind-a-wallet-only-gate.md)).

De hub bewaart nooit uw naam of geboortedatum. Hij bewaart er één beveiligde hash
van bij het account, die alleen zegt “deze PID hoort bij dit account”
([ADR-067](https://github.com/ma3u/MinimumViableHealthDataspacev2/blob/main/docs/ADRs/ADR-067-a-pid-links-to-an-account-by-a-keyed-fingerprint.md)).
Eén PID hoort bij één account, dus bepaal waar u begint.

**U hebt eerst Klarbefund en voegt de wallet later toe**

1. In de app geeft **Verbinden met EHDS › Een EHDS-account aanmaken** u een
   gebruikersnaam `kb-…` en een wachtwoord. **Wachtwoord tonen** of **Wachtwoord kopiëren**
   toont het opnieuw.
2. Open op een computer de website en kies **Inloggen met Keycloak**, met
   die gebruikersnaam en dat wachtwoord. Niet **Inloggen met d-you**: de wallet kan alleen
   een account openen waaraan hij al gekoppeld is, en dit account is dat nog niet.
3. Open **Gezondheidsprofiel › Uw EUDI-wallet koppelen**, kies **Uw EUDI-wallet
   koppelen** en scan de QR-code met d-you.
4. d-you noemt de dienst en vraagt om drie gegevens: voornamen, achternaam
   en geboortedatum. Keur ze goed met uw Digital ID-code.
5. De pagina meldt **d-you is gekoppeld**. Vanaf nu opent **Inloggen met d-you**
   dit account, en de app blijft verbonden zoals voorheen.

**U hebt eerst de wallet en voegt Klarbefund later toe**

1. Kies op de website **Inloggen met d-you (QR)** en scan de code.
   Keur dezelfde drie gegevens goed.
2. Er hoort nog geen account bij uw PID, dus biedt de pagina **Account aanmaken
   met deze PID** aan. Kies dit alleen als u geen Klarbefund-account hebt: als u
   er een hebt, koppelt u in plaats daarvan de wallet eraan zoals hierboven beschreven, omdat uw PID
   niet bij twee accounts kan horen.
3. De pagina toont eenmalig een gebruikersnaam `kb-…` en een wachtwoord. Bewaar beide en kies daarna
   **Opgeslagen, log me in**.
4. In de app **Verbinden met EHDS › Inloggen met een EHDS-account** met die
   gebruikersnaam en dat wachtwoord. De app en de wallet openen nu hetzelfde dossier.

**Wallet ontkoppelen**, op dezelfde pagina, verwijdert de hash; het account, het
dossier en de verbinding van de app blijven bestaan. Als u het account verwijdert, wordt de hash
mee verwijderd.

## Exports en uw rechten op uw gegevens

Alles wat de app bevat, kan hem verlaten, in de vorm die de ontvanger nodig heeft, en
alleen wanneer u dat zegt.

| Actie                             | Voor                                                                                                                                                      | Wat u krijgt                                                                                                                                                                                                                                                                    |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delen voor mijn arts              | een praktijk, de ePA                                                                                                                                      | een pdf-samenvatting met de originele pagina’s als bijlage, plus een [FHIR R4](https://hl7.org/fhir/R4/bundle.html)-bundel                                                                                                                                                      |
| Exporteren voor onderzoek (OMOP)  | een analyseteam                                                                                                                                           | OMOP CDM v5.4 [`measurement.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#measurement), [`person.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#person), [`observation_period.csv`](https://ohdsi.github.io/CommonDataModel/cdm54.html#observation_period) |
| Al mijn gegevens exporteren       | u, op grond van [art. 15](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#art_15) en [20](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#art_20) AVG | elk rapport, elke pagina, elke waarde, elk profielveld en elke toestemming, in één archief                                                                                                                                                                                      |
| Al mijn gegevens verwijderen      | u, [art. 17 AVG](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#art_17)                                                                                | de opslag wordt definitief gewist; het account dat de app op de hub heeft aangemaakt, met het dossier, de waarden en de toestemmingen, verdwijnt ook; de app meldt dit voordat het gebeurt                                                                                      |
| Diagnostiek exporteren            | de ontwikkelaars                                                                                                                                          | de herkende tekst en beide doorgangen van de tekstherkenning, om een verkeerd gelezen regel te herstellen                                                                                                                                                                       |
| Naar mijn Mac exporteren (Relate) | u, op uw eigen Mac                                                                                                                                        | een Relate-graaf van elk rapport en elke waarde, en uw weekgemiddelden uit Apple Health, verstuurd via uw wifi of een USB-kabel ([zie hieronder](#een-kopie-op-uw-eigen-mac-relate))                                                                                            |

De FHIR-bundel bevat elke waarde met haar LOINC-code, haar [UCUM](https://ucum.org/ucum)-eenheid, het
bereik dat het laboratorium heeft afgedrukt (als getallen waar ze leesbaar zijn, en altijd als
de afgedrukte tekst in [`referenceRange.text`](https://hl7.org/fhir/R4/observation-definitions.html#Observation.referenceRange.text)), en de pagina en regel waarvan ze is gelezen.
Een waarde die van een foto is gelezen, is ook in de bundel als voorlopig gemarkeerd.
De export voor de arts blijft met de bijgevoegde pagina’s binnen de [limiet van 25 MB](https://www.kbv.de/praxis/tools-und-services/praxisnachrichten/2025/10-09/alles-nur-eine-frage-muessen-befundberichte-arztbriefe-etc-sofort-eingestellt-werden) van de ePA.

Alles gaat via het deelmenu van het systeem: naar de ePA-app, Bestanden,
AirDrop of e-mail. Er is bewust geen eigen upload, omdat er
geen API naar de ePA bestaat voor een app als deze, en de burger is het
integratiepunt.

## Uw gezondheidsgraaf op deze iPhone

<img src="img/graph-menu.png" width="300" alt="Het menu ⋯, sectie Privacy en delen, met Gezondheidsgraaf op deze iPhone en Naar mijn Mac exporteren (Relate)"> <img src="img/graph.png" width="300" alt="Gezondheidsgraaf op deze iPhone: ingeschakeld, met het aantal rapporten, waarden, LOINC-codes en waarden zonder code in de graaf">

De app kan uw waarden bewaren als een verbonden graaf, op de telefoon en nergens
anders: elke waarde gekoppeld aan haar rapport, haar
[LOINC](https://loinc.org/)-code en de plek waar ze is gelezen. De graaf is
[Relate](https://github.com/relatedb/relate), een ingebedde graafdatabase die
[Cypher](https://opencypher.org/)-query's beantwoordt, en hij draait binnen de app.

1. Open het menu **⋯** en tik onder **Privacy en delen** op **Gezondheidsgraaf op deze iPhone**.
2. Schakel hem in. De app bouwt de graaf op uit uw rapporten; dat duurt een paar seconden.
3. Lees de aantallen: rapporten, waarden, LOINC-codes en waarden die nog geen code hebben.
4. Tik op een test onder **Uw tests in de tijd** om de waarden ervan op datum te zien,
   elk met haar herkomst en of ze van een foto of uit het eigen bestand van het
   laboratorium is gelezen.
5. Tik op **Waarden zonder code** om te zien wat het woordenboek nog niet kent.

<img src="img/graph-trend.png" width="300" alt="Eén test in de tijd, LDL-cholesterol: elke waarde met haar datum, haar bron en hoe ze is gelezen, beantwoord door een Cypher-query op de telefoon">

De graaf volgt uw rapporten: een rapport scannen, corrigeren of verwijderen werkt
hem bij. iOS versleutelt hem zolang de telefoon vergrendeld is, hij blijft buiten
elke back-up en wordt nooit ergens heen gestuurd. Als u hem uitschakelt, wordt hij
verwijderd; uw rapporten blijven.

## Een kopie op uw eigen Mac (Relate)

**Naar mijn Mac exporteren (Relate)** bewaart dezelfde graaf op een Mac die van u
is, zodat u hem daar kunt bevragen of
[Claude Desktop](https://claude.ai/download) vragen erover kunt laten
beantwoorden. Niets gaat via een cloud: de telefoon stuurt alleen naar die Mac,
via uw wifi of via een USB-kabel.

<img src="img/klarbefund-relate-claude.gif" width="640" alt="Animatie: de ontvanger start op de Mac en toont een QR-code; in Klarbefund, Menu, Naar mijn Mac exporteren (Relate); na het koppelen verstuurt Nu alles versturen 34 rapporten met 240 waarden terwijl de Mac elk rapport logt; de graaf op de Mac telt zijn knooppunten; Claude Desktop vraagt de lokale MCP-server naar LDL-cholesterol en krijgt vijf rijen terug">

De animaties tonen de hele weg met de fictieve ontwikkeldataset: Klarbefund in de Simulator, een wegwerpontvanger en -graaf op de Mac, en de echte MCP-uitwisseling die Claude Desktop gebruikt.

### Eenmalig, op de Mac

1. Haal de ontvanger op: kloon
   [ma3u/relate-hackathon-team](https://github.com/ma3u/relate-hackathon-team)
   en volg de [installatiehandleiding](https://github.com/ma3u/relate-hackathon-team/blob/main/docs/INSTALL.md).
2. Maak de versleutelde kluis waarin de graaf staat:
   `scripts/health_vault.sh create`. Het is een AES-256-schijfkopie; het
   wachtwoord ervan wordt in uw Sleutelhanger bewaard.

### De telefoon met de Mac koppelen

<img src="img/relate.png" width="300" alt="Naar mijn Mac exporteren, nog niet gekoppeld: wat het doet, het commando om op de Mac uit te voeren en het veld voor de koppelingslink (op een iPhone staat Scan de QR-code van de Mac erboven)"> <img src="img/relatePaired.png" width="300" alt="Naar mijn Mac exporteren, gekoppeld met een Mac genaamd Demo-Mac: het aantal waarden op de Mac, de twee schakelaars, Nu alles versturen en Versturen via USB-kabel">

1. Voer op de Mac `scripts/health_vault.sh receive` uit. Het ontgrendelt de kluis en toont een QR-code.
2. Open op de telefoon het menu **⋯**, **Privacy en delen**, **Naar mijn Mac exporteren (Relate)**.
3. Tik op **Scan de QR-code van de Mac** en scan de code. Sta **Lokaal netwerk** toe als iOS erom vraagt.
4. Het scherm toont nu de naam van de Mac en hoeveel waarden zijn graaf bevat.

De QR-code bevat het adres van de Mac, een geheim token en de vingerafdruk van
zijn certificaat. De app stuurt alleen naar de Mac die dat certificaat toont,
alleen via TLS en alleen naar een adres in uw eigen netwerk.

### Versturen via wifi

Telefoon en Mac op hetzelfde wifinetwerk, met `scripts/health_vault.sh receive` actief:

1. Schakel **Mijn rapporten versturen** in. Elk rapport gaat nu naar de Mac, en elk
   rapport dat u later scant of corrigeert, volgt vanzelf.
2. Schakel **Weekgemiddelden uit Apple Health versturen** in om uw wekelijkse
   rusthartslag, hartslagvariabiliteit, stappen en gewicht toe te voegen.
3. **Nu alles versturen** stuurt alles opnieuw, bijvoorbeeld nadat de graaf op de Mac opnieuw is opgebouwd.

### Versturen via een USB-kabel

<img src="img/relateUSB.png" width="300" alt="Versturen via USB-kabel, wachten op de Mac, met het commando om op de Mac uit te voeren en Annuleren"> <img src="img/relateUSBDone.png" width="300" alt="Versturen via USB-kabel, klaar: hoeveel waarden, rapporten en weekwaarden naar Demo-Mac zijn gegaan">

<img src="img/klarbefund-usb.gif" width="640" alt="Animatie: op de Mac wacht scripts/health_vault.sh usb op de iPhone; in Klarbefund, Versturen via USB-kabel; de Mac logt elk rapport zodra het aankomt en eindigt met 240 waarden uit 34 rapporten">

Gebruik de kabel als de telefoon en de Mac niet op hetzelfde wifinetwerk zitten
(een hotspot, een gastnetwerk, een kantoornetwerk dat apparaten gescheiden houdt):

1. Verbind de iPhone met een USB-kabel met de Mac en ontgrendel de telefoon. Als de
   telefoon vraagt of u deze computer vertrouwt, tikt u op **Vertrouw**.
2. Tik in **Naar mijn Mac exporteren (Relate)** op **Versturen via USB-kabel**. De app wacht op de Mac.
3. Voer op de Mac `scripts/health_vault.sh usb` uit.
4. Houd het scherm open. Als het klaar is, meldt de app hoeveel waarden,
   rapporten en weekwaarden naar de Mac zijn gegaan.

De Mac bewijst met het token uit de QR-code dat hij de gekoppelde Mac is voordat
de telefoon iets verstuurt, dus de telefoon moet eerst een keer gekoppeld zijn.
De telefoon luistert alleen op zijn eigen loopbackadres, dat niets in een netwerk
kan bereiken: de kabel is de enige weg naar binnen.

### Claude naar uw graaf vragen (optioneel)

[Claude Desktop](https://claude.ai/download) kan de graaf op uw Mac lezen via
[MCP](https://modelcontextprotocol.io/), alleen-lezen. Stap voor stap:
[Klarbefund → Relate → Claude](https://github.com/ma3u/relate-hackathon-team/blob/main/docs/KLARBEFUND.md#3-ask-claude-about-your-graph).
De server draait op uw Mac, maar de rijen die een vraag oplevert, gaan als
onderdeel van het gesprek naar Claude. Vraag dus naar trends en aantallen in
plaats van een heel dossier te plakken.

### Stoppen en vergeten

- **Deze Mac vergeten** verwijdert de koppeling van de telefoon. De Mac houdt wat hij heeft.
- Op de Mac vergrendelt `scripts/health_vault.sh unmount` de kluis weer.

## Privacy en veiligheid

<img src="img/privacy.png" width="300" alt="Privacy en veiligheid: de rapporten blijven op deze telefoon, er wordt niets verstuurd tenzij u het verstuurt, waar een uitleg vandaan komt">

De foto’s verlaten het apparaat nooit. Waarden, pagina’s en diagnostiek worden
[afzonderlijk versleuteld met een sleutel die niet beschikbaar is zolang de telefoon
vergrendeld is](https://developer.apple.com/documentation/security/ksecattraccessiblewhenunlockedthisdeviceonly) en nooit op een ander apparaat wordt teruggezet. De opslag is uitgesloten van
[iCloud-reservekopie](https://developer.apple.com/documentation/foundation/urlresourcevalues/isexcludedfrombackup). Wanneer de app niet op de voorgrond staat, wordt de inhoud afgedekt, zodat de
appkiezer niets toont, en bij terugkeer wordt om Face ID of de toegangscode gevraagd.

Dit is gecontroleerd, niet aangenomen: met de telefoon aan een kabel mislukt het kopiëren van een opgeslagen
dossier, van een export die in de tijdelijke map is achtergebleven of van de eigen momentopname
die het systeem van de app maakt telkens met een toegangsfout, en zo ziet [volledige bestandsbeveiliging](https://developer.apple.com/documentation/foundation/nsfileprotectioncomplete)
er van buitenaf uit. De volledige beoordeling, doelstelling voor
doelstelling, is de [zelfbeoordeling](self-assessment.md); wat er is getest en
hoe, staat in [bewijs](evidence.md).

## Geen medisch hulpmiddel

Klarbefund legt uit wat een meting is. De app stelt geen diagnose, beoordeelt
uw risico niet en beveelt geen behandeling aan. Geen enkel scherm zegt normaal of
afwijkend, geeft scores of adviseert. Een waarde die van een foto is gelezen, kan
verkeerd zijn gelezen en is gemarkeerd als voorlopig totdat u haar met het papier vergelijkt.
Referentiebereiken worden precies getoond zoals uw laboratorium ze heeft afgedrukt, en de
gepubliceerde bereiken ernaast zijn citaten met een bron, geen oordeel.

Waarom de app geen medisch hulpmiddel is in de zin van de [MDR](https://eur-lex.europa.eu/eli/reg/2017/745/oj/eng) en de richtsnoer
[MDCG 2019-11](https://health.ec.europa.eu/document/download/b45335c5-1679-4c71-a91c-fc7a4d37f12b_en), staat in de [zelfbeoordeling](self-assessment.md#regelgeving).

Raadpleeg altijd een arts voordat u een beslissing over uw gezondheid neemt.

## Wanneer iets verkeerd wordt gelezen

Een tekstherkenning leest een foto, en foto’s worden soms verkeerd gelezen. Drie dingen
helpen, in deze volgorde:

1. **Vergelijken met het papier.** De pagina en regel onder elke waarde staan er
   precies hiervoor. Tik op de waarde om haar te corrigeren; de correctie wordt bewaard naast het
   uitgelezen resultaat.
2. **Opnieuw lezen met deze versie**, in het menu van het rapport, na een update van de
   app: de pagina’s worden bewaard, zodat een betere lezer ze opnieuw kan lezen. Een
   nieuwe lezing die minder waarden vindt dan er zijn opgeslagen, wordt verworpen en nooit
   over de betere lezing heen opgeslagen.
3. **Ontbrekende waarden melden**, in het menu van het rapport, stuurt de labels van de
   regels die de app niet kon coderen, nooit uw getallen, zodat het woordenboek
   de spelling van het laboratorium kan leren. **Diagnostiek exporteren** geeft u een
   archief met de herkende tekst om bij een
   [issue](https://github.com/ma3u/MinimumViableHealthDataspacev2/issues/186) te voegen;
   het verlaat de telefoon alleen via het deelmenu, wanneer u het verstuurt.

## Hoe deze schermafbeeldingen worden gemaakt

De afbeeldingen in deze handleiding worden in een simulator gemaakt door
[`apps/ios/Scripts/capture-screenshots.sh`](https://github.com/ma3u/relate-hackathon-team/blob/main/apps/ios/Scripts/capture-screenshots.sh),
dat de app met de fictieve ontwikkeldataset rechtstreeks in elk scherm
start:

```bash
cd apps/ios
SEED=-MBDevData OUT=/tmp/shots \
  SCREENS="list detail scan trends reference history profile consent settings privacy consents connect graph relate relatePaired relateUSB relateUSBDone" \
  Scripts/capture-screenshots.sh
for f in /tmp/shots/*.png; do sips --resampleWidth 660 "$f" --out "../../docs/klarbefund/img/$(basename "$f")"; done
```

Voor twee afbeeldingen is een tik nodig, die een startargument niet kan geven:
`graph-menu.png` is het menu **⋯** geopend op de lijst, en `graph-trend.png` is
LDL-cholesterol geopend vanuit `-MBShot graph`. Beide worden op dezelfde manier
gemaakt, met `-MBDevData`.

De dataset wordt in code opgebouwd, in het geheugen, en wordt uit een release-build
weggelaten. Elk laboratorium en elke praktijk erin is verzonnen en elke waarde
bedacht, en dat is de enige reden waarom een schermafbeelding überhaupt mag worden gecommit: de regel in de
[ontwikkelaarshandleiding](developer-guide.md#twee-regels-waarover-niet-te-onderhandelen-valt) is
dat er geen echte gezondheidsgegevens in de repository terechtkomen, zelfs niet als afbeelding, zelfs
niet tijdelijk.
