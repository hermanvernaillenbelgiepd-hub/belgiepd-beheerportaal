// Fictional BelgiumPD RP: assess communication, judgement and collaboration,
// not real-world intervention or weapon tactics.
const choices=(prefix,items)=>items.map(([prompt,options,key],i)=>[
 prefix+(i+5),prompt,options,key
]);
export const specialtyQuestions={
 burger:choices('rp-',[
  ['Wat is een sterk begin voor een burgerscène?', ['Een doel met ruimte voor keuzes van anderen.','Een vast einde dat elke speler moet volgen.','Een verhaal dat alleen jouw personage centraal zet.','Een verrassing zonder aandacht voor de serverafspraken.'],'A'],
  ['Een medespeler stelt een onverwachte richting voor. Wat doe je?', ['Houd vast aan je geplande einde.','Kijk hoe je het voorstel kunt verwerken zonder afgesproken grenzen te overschrijden.','Laat de scène meteen vallen.','Vertel iedereen hoe het moet aflopen.'],'B'],
  ['Welke rol geef je aan andere spelers?', ['Ze voeren mijn tekst exact uit.','Ze kijken toe zonder iets te kunnen veranderen.','Ze krijgen een eigen doel of keuze die het verhaal beïnvloedt.','Iedereen krijgt dezelfde opdracht.'],'C'],
  ['Een speler wil liever niet deelnemen. Hoe ga je verder?', ['Doe alsof die al akkoord is.','Vraag publieke uitleg.','Stop definitief met alle burger-RP.','Respecteer de keuze en bied de andere spelers een aangepast vervolg.'],'D']
 ]),
 politie_k9:choices('k9-',[
  ['Je hond reageert anders dan tijdens training. Wat doe je?', ['Zet de opdracht door om ervaring op te doen.','Stop, meld wat je waarneemt en overleg met de instructeur.','Vraag een omstander het over te nemen.','Noteer het alleen achteraf.'],'B'],
  ['Een speler vraagt onverwacht om mee te doen aan je K9-RP. Wat controleer je?', ['Alleen of de speler tijd heeft.','Of je zelf een scène kunt winnen.','Of de rol, grenzen en afspraken duidelijk zijn voor iedereen.','Niets; deelname spreekt voor zich.'],'C'],
  ['Wat hoort in je evaluatie na een oefening?', ['Feitelijke observaties en een leerpunt.','Enkel of het resultaat geslaagd is.','Een oordeel over de persoon.','Geen evaluatie als het goed ging.'],'A'],
  ['Je hebt een opleiding nog niet afgerond. Wat zeg je bij een aanvraag buiten je bevoegdheid?', ['Ik regel het later.','Ik mag dit als iemand toekijkt zonder uitleg.','Ik doe dit als er niemand anders is.','Ik meld mijn niveau en vraag bevoegde begeleiding.'],'D']
 ]),
 politie_rago:choices('rago-',[
  ['Welke informatie geef je bij een waarneming door?', ['Feiten, onzekerheden en een duidelijke referentie.','Alleen je conclusie.','Elke onbevestigde tip.','Enkel wat je zelf verwacht.'],'A'],
  ['Twee meldingen spreken elkaar tegen. Wat doe je?', ['Kies de recentste als waarheid.','Markeer het verschil en vraag bevestiging.','Wacht altijd tot de dienst afgelopen is.','Sla beide meldingen over.'],'B'],
  ['Een collega vraagt je een taak buiten je opleiding op te nemen. Wat zeg je?', ['Dat je het zonder begeleiding probeert.','Dat de taak vervalt.','Dat je je bevoegdheid meldt en doorverwijst.','Dat je achteraf uitleg vraagt.'],'C'],
  ['Wat maakt een overdracht bruikbaar?', ['Een voorspelling zonder bron.','Alleen de namen van je team.','Een volledig verhaal zonder prioriteiten.','Kort de bevestigde feiten, onzekerheden en open acties.'],'D']
 ]),
 politie_dispatch:choices('disp-',[
  ['Een melding bevat nog geen locatie. Wat doe je?', ['Je stuurt een team op basis van een gok.','Je vraagt de locatie en leest ze ter controle terug.','Je sluit de melding.','Je deelt ze in een algemeen kanaal.'],'B'],
  ['Twee diensten vragen tegelijk ondersteuning. Wat helpt eerst?', ['De laatste beller automatisch voorrang geven.','Een keuze maken zonder toelichting.','De urgentie verduidelijken en zo nodig opschalen.','Alle oproepen doorschuiven.'],'C'],
  ['Een team bevestigt je bericht niet. Wat doe je?', ['Je controleert of het bericht is ontvangen.','Je markeert het als afgehandeld.','Je vult zelf een antwoord in.','Je start een nieuw dossier zonder verband.'],'A'],
  ['Wat geef je bij een wissel door?', ['Alleen afgeronde meldingen.','Een ongefilterde chatgeschiedenis.','Enkel de teams die online zijn.','Lopende meldingen, prioriteiten en open acties.'],'D']
 ]),
 politie_ae:choices('ae-',[
  ['Tijdens een fictieve oefenscène is onduidelijk wie coördineert. Wat doe je?', ['Je neemt zonder overleg over.','Je pauzeert en laat de verantwoordelijkheid verduidelijken.','Je gaat verder op eigen interpretatie.','Je wacht met melden tot na afloop.'],'B'],
  ['Een speler geeft aan dat de RP-scène over een afgesproken grens gaat. Wat doe je?', ['Je zegt dat het onderdeel is van het spel.','Je negeert de opmerking tot na afloop.','Je pauzeert en stemt een veilige voortzetting af.','Je vraagt de speler publiek om bewijs.'],'C'],
  ['Wat hoort in de nabespreking?', ['Concrete observaties en verbeterafspraken.','Wie de scène volgens jou heeft gewonnen.','Enkel complimenten aan je eigen team.','Uitsluitend wat andere spelers fout deden.'],'A'],
  ['Er is geen bevoegde begeleider beschikbaar. Wat doe je als stagiair?', ['Je laat een andere stagiair overnemen.','Je beslist zelf wanneer je voldoende klaar bent.','Je start alvast zonder overleg.','Je stelt de opdracht uit of vraagt bevoegde vervanging.'],'D']
 ]),
 politie_lrd:choices('lrd-',[
  ['Een getuige noemt iets wat die enkel van een ander hoorde. Hoe noteer je dat?', ['Als zelfstandig bewezen feit.','Als informatie uit tweede hand met bron en onzekerheid.','Niet, het kan nooit relevant zijn.','Als je eigen waarneming.'],'B'],
  ['Je vindt een tegenstrijdigheid in je samenvatting. Wat doe je?', ['Je behoudt enkel je eerste vermoeden.','Je laat het verschil weg.','Je noteert beide versies en verifieert waar mogelijk.','Je kiest de kortste versie.'],'C'],
  ['Een collega zonder dossierbevoegdheid vraagt om het verslag. Wat doe je?', ['Geen inzage geven en verwijzen naar de bevoegde leiding.','Alleen via privébericht sturen.','Mondeling volledig voorlezen.','Een screenshot zonder titel sturen.'],'A'],
  ['Wat hoort bij een overdracht aan een bevoegde collega?', ['Alleen je persoonlijke vermoeden.','Alleen de conclusie, zonder bron.','Een kopie in een openbaar kanaal.','De feiten, bronnen en onbeantwoorde vragen.'],'D']
 ]),
 politie_radio_bm:choices('rbm-',[
  ['Je verstaat een radio-opdracht niet. Wat doe je?', ['Je gaat af op een vermoeden.','Je vraagt om herhaling van het ontbrekende onderdeel.','Je antwoordt dat alles duidelijk is.','Je negeert de oproep.'],'B'],
  ['Het kanaal is druk en je update is niet dringend. Wat doe je?', ['Je praat luider.','Je onderbreekt elk gesprek.','Je wacht op ruimte en houdt de update kort.','Je herhaalt dezelfde oproep meermaals.'],'C'],
  ['Hoe help je een nieuwe collega bij een fout op de radio?', ['Geef rustige, concrete feedback op een geschikt moment.','Zet de opname publiek.','Vraag anderen erover te stemmen.','Laat alle communicatie door jou lopen.'],'A'],
  ['Wat hoort niet op een algemeen radiokanaal?', ['Een beknopte statusupdate.','Een passende roepnummerbevestiging.','Een verduidelijkingsvraag.','Vertrouwelijke dossierdetails zonder noodzaak.'],'D']
 ]),
 politie_signalisatie:choices('sig-',[
  ['De omstandigheden in een RP-werkzone veranderen. Wat doe je?', ['Laat alles ongewijzigd.','Meld de verandering en stem een veilige aanpassing af.','Verlaat de post zonder bericht.','Laat omstanders beslissen.'],'B'],
  ['Politie en dépannage geven verschillende aanwijzingen in dezelfde scène. Wat doe je?', ['Herhaal alleen je eigen aanwijzing.','Vraag spelers zelf te kiezen.','Stem af wie coördineert en geef daarna één duidelijk bericht.','Stop met communiceren.'],'C'],
  ['Wat geef je bij de overdracht van een post door?', ['Wat nog geldt, wie verantwoordelijk is en welke risico’s openstaan.','Alleen je eigen roepnummer.','Alleen de oorspronkelijke opdracht.','Niets als de collega ter plaatse is.'],'A'],
  ['Je wordt gevraagd een taak zonder de nodige opleiding uit te voeren. Wat doe je?', ['Je probeert het zolang er niemand kijkt.','Je zegt dat de opleiding afgerond is.','Je vraagt een omstander om hulp.','Je meldt je grens en vraagt begeleiding.'],'D']
 ]),
 politie_to:choices('to-',[
  ['Twee ploegen vragen tegelijk ondersteuning. Wat doe je?', ['Kies de eerste ploeg zonder overleg.','Vraag wat dringend is en stem de prioriteit af met de leiding.','Beloof beide ploegen dat je meteen komt.','Laat beide oproepen onbeantwoord.'],'B'],
  ['Een ploeg is onzeker over haar taak in een RP-scène. Hoe ondersteun je?', ['Neem de volledige scène over.','Corrigeer iedereen in een openbaar kanaal.','Verduidelijk de afspraken met de ploeg en verwijs zo nodig door.','Geef twee tegenstrijdige opdrachten om te testen.'],'C'],
  ['Wat deel je bij de overdracht aan de volgende TO?', ['Lopende ondersteuning, afgesproken acties en wie het aanspreekpunt is.','Enkel hoeveel uren je online was.','Privédetails zonder relevantie.','Alleen afgeronde opdrachten.'],'A'],
  ['Wat doe je bij een vraag buiten je bevoegdheid?', ['Je geeft zonder controle toestemming.','Je maakt zelf een uitzondering.','Je laat het aan een willekeurige collega.','Je zegt waar je bevoegdheid stopt en schakelt de juiste leiding in.'],'D']
 ])
};
export const applicationScenarioPrompts={
 politie_ae:['Een geplande FiveM-oefening wordt onderbroken omdat spelers de rolverdeling anders hebben begrepen. Hoe pauzeer je de scène, maak je afspraken en bespreek je het achteraf?',"Tijdens een fictieve FiveM-oefening ontstaat discussie tussen deelnemers over wie de leiding heeft. Hoe breng je de communicatie terug op één lijn, bewaak je de afgesproken grenzen en evalueer je de samenwerking?","Een nieuwe AE-stagiair geeft tijdens een fictieve oefensessie aan dat hij de opdracht niet begrijpt. Hoe reageer je als teamlid, welke ondersteuning vraag je en wat bespreek je tijdens de nabespreking?"],
 politie_k9:['Tijdens een K9-trainingsscène in FiveM geeft een medespeler aan dat een afgesproken grens niet duidelijk is. Hoe reageer je, hoe betrek je de instructeur en wanneer laat je de scène hervatten?',"Tijdens een fictieve K9-opleiding merkt de begeleider dat de hond anders reageert dan verwacht. Hoe bespreek je de observaties, respecteer je de grenzen van je opleiding en zorg je voor een passende nabespreking?","Een medespeler wil onverwacht deelnemen aan een FiveM K9-scène maar kent de afspraken nog niet. Hoe verduidelijk je de rollen en grenzen en betrek je de instructeur?"],
 politie_to:['Twee ploegen vragen tegelijk hulp in FiveM: één heeft onduidelijke taakafspraken, de andere wil een nabespreking. Welke vraag pak je eerst op, wie informeer je en hoe draag je over?',"Een nieuwe collega vraagt jou als TO om hulp bij een fictieve RP-opdracht waarvoor jij geen beslissingsbevoegdheid hebt. Hoe ondersteun je de ploeg zonder de leiding over te nemen en hoe volg je de vraag op?","Bij een FiveM-dienstwissel staan verschillende ondersteuningsvragen open. Hoe bepaal je samen met de leiding de prioriteiten, documenteer je afspraken en draag je de opvolging over?"],
 brandweer:['Bij een fictieve oefening geeft een collega aan dat de taakverdeling onduidelijk is. Wat meld je aan de bevelvoerder en hoe werk je samen met de andere diensten?',"Tijdens een fictieve multidisciplinaire oefening krijgen twee brandweerploegen verschillende taakafspraken. Hoe verduidelijk je de opdracht met de bevelvoerder en hoe stem je de communicatie met de andere diensten af?","Een brandweerstagiair merkt in een FiveM-oefening een probleem met materiaal of afspraken. Hoe meld je dit, blijf je binnen je opleidingsniveau en bespreek je het achteraf?"],
 ambulance:['In een FiveM-scène komen twee tegenstrijdige meldingen binnen. Hoe controleer je de informatie en wat geef je door aan je team zonder onnodige gegevens te delen?',"Bij een fictieve ambulanceoverdracht is een deel van de informatie onduidelijk. Welke verduidelijking vraag je, hoe respecteer je de privacy van de speler en hoe bevestig je de overdracht?","Tijdens een FiveM-zorgscène vraagt een speler om een handeling waarvoor je nog niet bent opgeleid. Hoe leg je je grenzen uit, wie betrek je en hoe bewaak je een goede samenwerking?"],
 depannage:['In een FiveM-scène wil een speler zijn voertuig meteen vrij, maar politie en dépannage hebben nog geen gezamenlijke afspraken. Hoe leg je het uit aan de speler en wie stemt de voortzetting af?',"Tijdens een fictieve bergingsscène vragen twee spelers tegelijk hulp. Hoe verduidelijk je hun vragen, stem je prioriteiten af en communiceer je over de wachttijd zonder onrealistische beloften?","Een FiveM-speler betwist de afspraken rond zijn voertuig terwijl politie en dépannage samenwerken. Hoe behandel je de feedback, respecteer je de taakverdeling en draag je de opvolging over?"],
 burger:['Bedenk een origineel FiveM-burgerscenario. Wat is het startpunt, welke rollen kunnen andere spelers kiezen en hoe kan de scène op meerdere manieren aflopen?',"Ontwerp een originele FiveM-burgerscène rond een buurtfeest waarbij iets onverwachts gebeurt. Geef minstens drie spelers een eigen rol, een keuze en ruimte voor een verschillend einde.","Bedenk een FiveM-burgerscenario rond een misverstand tussen twee fictieve ondernemingen. Hoe kunnen burgers en eventueel hulpdiensten vrijwillig deelnemen, welke onverwachte wending is mogelijk en hoe voorkom je een vooraf opgelegd einde?"]
};

 // Reviewer-only prompts for human assessment, not an automatic scoring model.
export const applicationScenarioCriteria={
 politie_ae:['Teamafstemming en duidelijke rolverdeling','Respect voor RP-grenzen en opleidingsniveau','Communicatie met de bevoegde leiding','Constructieve evaluatie en leerpunten'],
 politie_k9:['Aandacht voor welzijn en afgesproken grenzen','Respect voor begeleider en opleidingsbevoegdheid','Feitelijke observaties en communicatie','Zelfreflectie en passende vervolgafspraken'],
 politie_to:['Prioritering en afstemming met leiding','Ondersteunen zonder onbevoegd overnemen','Heldere overdracht en opvolging','Constructieve feedback'],
 brandweer:['Veiligheidsbewustzijn en opleidingsgrenzen','Communicatie met bevelvoerder','Samenwerking met andere diensten','Terugkoppeling en leerpunten'],
 ambulance:['Competentiegrenzen en teamafstemming','Zorgvuldige informatieoverdracht','Respectvolle communicatie en privacy','Reflectie en opvolging'],
 depannage:['Veiligheidsbewustzijn in de fictieve scène','Afstemming en taakverdeling met andere diensten','Communicatie met betrokken spelers','Duidelijke overdracht en afspraken'],
 burger:['Originaliteit en een geloofwaardig vertrekpunt','Actieve rol en keuzevrijheid voor medespelers','Meerdere mogelijke uitkomsten','Respect voor serverregels en afgesproken RP-grenzen']
};
