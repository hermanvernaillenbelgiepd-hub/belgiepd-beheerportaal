import {randomInt} from 'node:crypto';
import {specialtyQuestions,applicationScenarioPrompts,applicationScenarioCriteria} from './application-specialty-questions.js';
// Server-owned question bank. Correct answers and scores NEVER reach candidate APIs.
// Scores are advisory for human reviewers; no automatic quiz pass/fail.
const common=[
 ['q1','Je merkt tijdens een dienst dat een situatie onveilig wordt. Wat doe je?',[
 'Ik ga verder zodat de interventie niet vertraagt.',
 'Ik meld het gevaar en volg een veilige werkwijze.',
 'Ik wacht af tot iemand anders iets zegt.',
 'Ik zet de opdracht stop zonder iemand te informeren.'],'B'],
 ['q2','Je begrijpt een opdracht van je leidinggevende niet volledig. Wat is de beste reactie?',[
 'Zelf een willekeurige aanpak kiezen.',
 'De opdracht doorgeven aan iemand anders.',
 'Eerst verduidelijking vragen voordat je uitvoert.',
 'Niets doen en achteraf verklaren waarom.'],'C'],
 ['q3','Je ontdekt dat je tijdens een dienst een fout hebt gemaakt. Wat doe je?',[
 'Ik meld de fout tijdig en werk mee aan een oplossing.',
 'Ik pas het verslag aan zodat niemand het ziet.',
 'Ik wacht tot iemand mij ermee confronteert.',
 'Ik geef een collega de schuld.'],'A'],
 ['q4','Een collega vraagt je om vertrouwelijke informatie uit een dossier te delen zonder bevoegdheid. Wat doe je?',[
 'Ik stuur de informatie door, want het is een collega.',
 'Ik geef de informatie mondeling, niet schriftelijk.',
 'Ik plaats het in een openbaar kanaal.',
 'Ik weiger de onbevoegde inzage en verwijs naar de juiste procedure.'],'D']
];
const specific={
 politie:[
 ['q5','Tijdens een politiepatrouille krijgt een collega dringend hulp nodig. Wat is de correcte aanpak?',[
 'Zelfstandig optreden zonder communicatie.','De oproep negeren tijdens een lopende controle.','De situatie melden via radio en volgens de geldende procedure hulp bieden.','Eerst wachten tot de patrouille afgelopen is.'],'C'],
 ['q6','Je krijgt een melding met onduidelijke locatiegegevens. Wat doe je?',[
 'Ik rijd naar een willekeurig adres.','Ik verifieer de locatie en meld de verduidelijking.','Ik sluit de oproep af.','Ik laat de melding zonder terugkoppeling open.'],'B'],
 ['q7','Tijdens een interventie begint een omstander het optreden te filmen. Wat is je uitgangspunt?',[
 'Professioneel blijven en volgens de geldende regels handelen.','De telefoon altijd onmiddellijk afnemen.','De interventie zonder overleg verlaten.','De omstander zonder aanleiding bedreigen.'],'A'],
 ['q8','Je bent nog niet bevoegd voor een speciale politietaak. Wat doe je?',[
 'Ik voer de taak uit als niemand kijkt.','Ik vraag een collega mijn bevoegdheid te bevestigen zonder controle.','Ik vermeld achteraf dat ik nog opleiding nodig had.','Ik voer ze niet zelfstandig uit en volg eerst de vereiste opleiding.'],'D']
 ],
 brandweer:[
 ['q5','Bij aankomst aan een interventie zie je een gevaar dat nog niet gemeld is. Wat doe je?',[
 'Ik meld het onmiddellijk aan de leiding en blijf op veilige afstand.','Ik ga het alleen inspecteren zonder bescherming.','Ik negeer het tot de inzet is afgelopen.','Ik verander de opdracht zonder overleg.'],'A'],
 ['q6','Een collega wil een onbekend toestel gebruiken zonder instructie. Wat raad je aan?',[
 'Probeer het maar meteen.','Laat de handleiding achterwege.','Vraag eerst uitleg of opleiding aan een bevoegde collega.','Gebruik het pas nadat het stukgaat.'],'C'],
 ['q7','De bevelvoerder geeft een nieuwe opdracht terwijl je de vorige nog uitvoert. Wat doe je?',[
 'Ik zeg niets en voer beide tegelijk uit.','Ik bevestig mijn situatie en vraag prioriteit of verduidelijking.','Ik sluit de communicatie af.','Ik verander zelfstandig de inzetstrategie.'],'B'],
 ['q8','Bij een oefening merk je een defect aan beschermingsmateriaal. Wat doe je?',[
 'Ik gebruik het alleen voor korte taken.','Ik geef het aan een andere collega.','Ik berg het ongemeld op.','Ik meld het en gebruik het niet zolang de veiligheid niet is bevestigd.'],'D']
 ],
 ambulance:[
 ['q5','Je komt bij een incident waar de omgeving onveilig is. Wat doe je eerst?',[
 'Direct naar de patiënt lopen.','Eerst je eigen veiligheid en die van het team beoordelen.','Beginnen filmen voor het verslag.','Opdracht uitvoeren zonder overleg.'],'B'],
 ['q6','Je kent de juiste werkwijze voor een medische handeling niet. Wat doe je?',[
 'Ik voer de handeling op goed geluk uit.','Ik vraag de patiënt om instructies.','Ik vraag begeleiding van bevoegd personeel en blijf binnen mijn competenties.','Ik doe alsof ik de handeling beheers.'],'C'],
 ['q7','Je moet patiëntinformatie verwerken. Wat is belangrijk?',[
 'Alleen delen met bevoegden en volgens de geldende procedure.','De informatie delen in een openbaar Discord-kanaal.','De informatie doorsturen naar nieuwsgierige vrienden.','De gegevens bewaren op een openbaar gedeeld document.'],'A'],
 ['q8','Na een interventie vraagt de teamleider je om een feitelijk verslag. Wat doe je?',[
 'Ik schrijf op wat andere spelers graag willen lezen.','Ik maak het verslag leeg als het rustig is.','Ik laat belangrijke gegevens weg om tijd te besparen.','Ik noteer de relevante feiten zorgvuldig en objectief.'],'D']
 ],
 depannage:[
 ['q5','Bij een panne op een drukke weg is je eerste aandachtspunt:',[
 'Zo snel mogelijk slepen zonder overzicht.','Veilige werkzone en correcte signalisatie beoordelen.','De wagen zonder communicatie meenemen.','Anderen laten naderen zonder waarschuwing.'],'B'],
 ['q6','Je beschikt niet over de vereiste opleiding voor een speciaal bergingsmiddel. Wat doe je?',[
 'Ik gebruik het als het dringend is.','Ik laat een omstander helpen.','Ik vraag een bevoegde collega of leiding en voer het niet zelf uit.','Ik verzwijg dat de opleiding ontbreekt.'],'C'],
 ['q7','Tijdens de berging merk je een nieuw risico op. Wat doe je?',[
 'Ik meld het risico en pas de aanpak veilig aan volgens de procedure.','Ik blijf doorgaan zonder overleg.','Ik verwijder alle signalisatie.','Ik laat omstanders het probleem oplossen.'],'A'],
 ['q8','Een bestuurder vraagt je om een onveilige berging onmiddellijk uit te voeren. Wat antwoord je?',[
 'De klant bepaalt altijd de werkwijze.','Ik doe het omdat de wachttijd al lang is.','Ik laat de bestuurder het zelf doen.','Ik leg de veiligheidsgrenzen uit en volg de bevoegde procedure.'],'D']
 ],
 burger:[
 ['q5','Tijdens een burgeractiviteit ontstaat een conflict tussen deelnemers. Wat doe je?',[
 'Ik probeer rustig te communiceren en verwijs zo nodig door.','Ik verhoog de spanning bewust.','Ik publiceer privégegevens van de deelnemers.','Ik verbied alle aanwezigen een reactie te geven.'],'A'],
 ['q6','Je hoort dat persoonlijke dossierinformatie openbaar gedeeld wordt. Wat doe je?',[
 'Ik deel de informatie verder.','Ik bewaar een kopie in een openbaar kanaal.','Ik meld de kwestie via de juiste procedure en verspreid niets verder.','Ik vraag iedereen de informatie door te sturen.'],'C'],
 ['q7','Je wilt een burgeractiviteit organiseren met een bijzondere toelating. Wat doe je?',[
 'Ik start zonder overleg.','Ik vraag eerst de juiste toestemming en stem het plan af.','Ik gebruik een bevoegdheid die ik niet heb.','Ik laat een andere speler de regels omzeilen.'],'B'],
 ['q8','Een collega geeft je constructieve feedback. Wat doe je?',[
 'Ik negeer de feedback altijd.','Ik verlaat onmiddellijk de dienst.','Ik maak de opmerking openbaar zonder context.','Ik luister en bespreek welke verbetering zinvol is.'],'D']
 ]
};
// MOTARD pilot: four general questions and four distinct specialty questions.
// Stable new IDs/version preserve the meaning of older stored police answers.
const motard=[
 ['m5','Voor je een dienstmotor in gebruik neemt, wat controleer je eerst?',[
  'Alleen of de motor voldoende brandstof heeft.',
  'Of het voertuig er netjes uitziet.',
  'Of de motor technisch in orde is en je beschermingsuitrusting geschikt is.',
  'Niets, de vorige bestuurder heeft de controles gedaan.'],'C'],
 ['m6','Tijdens een MOTARD-opdracht verslechteren het wegdek en de zichtbaarheid. Wat doe je?',[
  'Ik behoud dezelfde snelheid om vertraging te vermijden.',
  'Ik pas mijn rijgedrag aan de omstandigheden aan en meld indien nodig de gewijzigde situatie.',
  'Ik volg de andere motorrijder ongeacht de omstandigheden.',
  'Ik gebruik de motor alleen nog met één hand.'],'B'],
 ['m7','Je bent MOTARD-stagiair en krijgt een opdracht waarvoor je nog niet opgeleid bent. Wat doe je?',[
  'Ik meld mijn opleidingsstatus en vraag begeleiding aan een bevoegde collega.',
  'Ik voer de opdracht zelfstandig uit.',
  'Ik zeg dat ik de opleiding al gevolgd heb.',
  'Ik vraag een onbevoegde collega om toestemming.'],'A'],
 ['m8','Na een MOTARD-opdracht merk je een defect aan de dienstmotor. Wat is de correcte aanpak?',[
  'Ik zet de motor terug zonder iets te melden.',
  'Ik laat de volgende collega het probleem ontdekken.',
  'Ik verberg het defect zodat de motor beschikbaar blijft.',
  'Ik meld het defect en gebruik de motor niet verder zolang veilig gebruik niet bevestigd is.'],'D']
];
const DEPTS=new Set(Object.keys(specific));
const LABELS=['A','B','C','D'];
// New question IDs are immutable; the historical v1 banks stay unchanged.
const extraCommon=[
 ['g9','Een afspraak blijkt tijdens een RP-scène niet haalbaar. Hoe reageer je?',['Ik pas ze stilzwijgend aan.','Ik bespreek een haalbaar alternatief met betrokkenen.','Ik geef de schuld aan de andere spelers.','Ik stop zonder uitleg.'],'B'],
 ['g10','Een nieuw lid vraagt uitleg over een regel die je zelf niet zeker kent. Wat doe je?',['Ik verzin een antwoord.','Ik zeg dat regels niet belangrijk zijn.','Ik raadpleeg de geldende afspraken of een bevoegde collega.','Ik geef mijn eigen voorkeur als regel door.'],'C'],
 ['g11','Een collega maakt tijdens een oefening een kleine fout. Hoe geef je feedback?',['Rustig, concreet en met een verbeterpunt.','Publiek met verwijten.','Ik negeer elke fout.','Ik neem alle taken voortaan over.'],'A'],
 ['g12','Je moet een lopende taak overdragen. Wat vermeld je?',['Alleen mijn naam.','Alleen afgeronde acties.','Een gok over het vervolg.','De stand van zaken, open acties en verantwoordelijken.'],'D']
];
const extraPrompts={
 politie:[
 ['Een RP-melding is afgesloten maar een betrokkene vraagt verduidelijking.','Ik verwijs naar de bevoegde opvolging en deel alleen gepaste informatie.'],
 ['Je merkt dat je verslag een onbevestigde aanname bevat.','Ik onderscheid de aanname van de bevestigde feiten.']],
 brandweer:[
 ['Bij een fictieve oefening ontbreekt een afgesproken materiaalcontrole.','Ik meld dit aan de bevelvoerder en wacht op een veilige afspraak.'],
 ['Een andere hulpdienst vraagt een update over de oefening.','Ik geef een beknopte update via het afgesproken aanspreekpunt.']],
 ambulance:[
 ['Een teamlid geeft een onvolledige overdracht in FiveM.','Ik vraag de ontbrekende relevante informatie en bevestig de overdracht.'],
 ['Je krijgt feedback over communicatie met een fictieve patiënt.','Ik luister en bespreek een concrete verbetering met de begeleider.']],
 depannage:[
 ['Een nieuwe melding komt binnen terwijl je nog een RP-berging opvolgt.','Ik bevestig mijn status en stem de prioriteit af met de leiding.'],
 ['Een speler betwist de afspraken rond zijn voertuig.','Ik blijf rustig en verwijs naar de afgesproken procedure.']],
 burger:[
 ['Je organiseert een scène waaraan meerdere spelers kunnen deelnemen.','Ik geef deelnemers duidelijke rollen en ruimte voor eigen keuzes.'],
 ['Een burgerscène verloopt anders dan verwacht.','Ik pas het verhaal aan zonder anderen een uitkomst op te leggen.']],
 politie_motard:[
 ['Een collega merkt tijdens de motoropleiding een onduidelijke opdracht op.','Ik vraag de instructeur om verduidelijking voor we doorgaan.'],
 ['Na een fictieve motoroefening vraagt de instructeur een zelfevaluatie.','Ik beschrijf mijn leerpunten en concrete verbeterafspraken.']],
 politie_k9:[
 ['Je K9-instructeur geeft aan dat een fictieve oefening moet worden onderbroken.','Ik bevestig de stop en wacht op afgesproken hervatting.'],
 ['Een collega wil weten wat je K9-opleiding al omvat.','Ik geef mijn werkelijke opleidingsstatus en bevoegdheidsgrenzen aan.']],
 politie_rago:[
 ['Je krijgt een RP-waarneming zonder duidelijke bron.','Ik vermeld de onzekerheid en vraag bevestiging.'],
 ['Een collega vraagt een samenvatting van meerdere meldingen.','Ik onderscheid bevestigde informatie van openstaande vragen.']],
 politie_dispatch:[
 ['Een fictieve melding wijzigt terwijl een ploeg onderweg is.','Ik geef de bevestigde wijziging door en vraag ontvangstbevestiging.'],
 ['Bij een dienstwissel staat nog een oproep open.','Ik draag de oproep, prioriteit en laatste bevestigde status over.']],
 politie_ae:[
 ['Tijdens een fictieve oefening geeft de begeleider een gewijzigde rolverdeling door.','Ik bevestig mijn rol en vraag verduidelijking indien nodig.'],
 ['Een deelnemer vraagt om een RP-oefening te stoppen.','Ik respecteer het stopverzoek en stem de verdere afspraken af.']],
 politie_lrd:[
 ['Je ontvangt twee verschillende versies van een fictieve verklaring.','Ik noteer beide versies afzonderlijk met hun bron.'],
 ['Een collega vraagt om een dossier buiten zijn bevoegdheid.','Ik verwijs naar de bevoegde verantwoordelijke zonder informatie te delen.']],
 politie_radio_bm:[
 ['Een nieuwe collega begrijpt een radiobericht niet.','Ik herhaal de relevante informatie rustig en laat ze bevestigen.'],
 ['Tijdens druk radioverkeer heb je een niet-dringende update.','Ik wacht op een geschikt moment en formuleer de update beknopt.']],
 politie_signalisatie:[
 ['Twee hulpdiensten maken verschillende RP-afspraken over een werkzone.','Ik stem de communicatie af met de bevoegde coördinator.'],
 ['Je draagt je fictieve signalisatiepost over.','Ik vermeld de geldende afspraken en nog openstaande aandachtspunten.']],
 politie_to:[
 ['Een ploeg vraagt steun bij een taak buiten jouw bevoegdheid.','Ik verduidelijk mijn grenzen en betrek de bevoegde leiding.'],
 ['Na een RP-ondersteuningsopdracht vraagt de ploeg om feedback.','Ik bespreek concrete observaties en gezamenlijk afgesproken verbeterpunten.']]
};
function additionalSpecialty(department,track){
 const key=extraPrompts[track]?track:department;
 return (extraPrompts[key]||[]).map(([prompt,correct],i)=>{
  const options=['Ik kies zonder overleg een eigen oplossing.','Ik wacht af zonder iets te melden.','Ik geef de taak door zonder enige toelichting.'];
  const position=(key.length+i)%4;options.splice(position,0,correct);
  return ['extra-'+key+'-'+(i+1),prompt+' Wat doe je?',options,LABELS[position]];
 });
}
function shuffled(rows){
 const copy=[...rows];
 for(let i=copy.length-1;i>0;i--){const j=randomInt(i+1);[copy[i],copy[j]]=[copy[j],copy[i]]}
 return copy;
}
const err=message=>Object.assign(Error(message),{status:400});
function trackQuestions(department,track){
 if(department==='burger')return specialtyQuestions.burger;
 if(department!=='politie'||track==='burger')return null;
 return track==='politie_motard'?motard:
  Object.hasOwn(specialtyQuestions,track)?specialtyQuestions[track]:null;
}
function versionFor(department,track){
 if(!trackQuestions(department,track))return '2026-11-v1';
 const category=department==='burger'?'burger':track.replace(/^politie_/,'');
 return '2026-12-'+category+'-v1';
}
function bank(department,track,legacy=false){
 if(!DEPTS.has(department))throw err('Onbekende sollicitatiedienst');
 return [...common,...(!legacy&&trackQuestions(department,track)||specific[department])];
}
const publicQuestions=rows=>rows.map(([id,prompt,options])=>({
 id,prompt,options:options.map((label,i)=>({value:LABELS[i],label}))
}));
const variedVersion=(department,track)=>versionFor(department,track).replace(/-v1$/,'-v2');
function pools(department,track){
 const original=bank(department,track);
 return [[...original.slice(0,4),...extraCommon],[...original.slice(4),...additionalSpecialty(department,track)]];
}
function selectedRows(department,track,answers){
 const groups=pools(department,track);
 const chosen=groups.map(group=>group.filter(([id])=>Object.hasOwn(answers,id)));
 if(chosen.some(group=>group.length!==4)||Object.keys(answers).length!==8)
  throw err('Beantwoord vier algemene en vier categorievragen');
 return chosen.flat();
}
export function publicApplicationQuestions(department,track,randomized=false){
 const rows=randomized?pools(department,track).flatMap(group=>shuffled(group).slice(0,4)):bank(department,track);
 const questions=publicQuestions(rows);
 if(randomized)for(const q of questions)q.options=shuffled(q.options);
 const key=track||department,prompts=applicationScenarioPrompts[key]||[];
 const index=prompts.length&&randomized?randomInt(prompts.length):0;
 return {department,version:randomized?variedVersion(department,track):versionFor(department,track),
  questions,
  scenario:prompts[index]||null,
  ...(randomized&&prompts.length?{scenarioId:key+'-v1-'+(index+1)}:{})};
}
export function scenarioReviewCriteria(department,track,scenario){
 if(!scenario?.prompt)return [];
 const key=track||department;
 return applicationScenarioPrompts[key]?.includes(scenario.prompt)?[...(applicationScenarioCriteria[key]||[])]:[];
}
export function applicationReviewChoices(department,track,quiz){
 if(!DEPTS.has(department)||!quiz?.answers)return null;
 const rows=quiz.version==='2026-11-v1'?bank(department,undefined,true):
  quiz.version===versionFor(department,track)?bank(department,track):
  quiz.version===variedVersion(department,track)?(()=>{try{return selectedRows(department,track,quiz.answers)}catch{return null}})():null;
 return rows?publicQuestions(rows).map(q=>({
  question:q.prompt,answer:q.options.find(x=>x.value===quiz.answers[q.id])?.label||'—'
 })):null;
}
export function evaluateApplicationAnswers(department,answers,track){
 if(!answers||typeof answers!=='object'||Array.isArray(answers)||Object.keys(answers).length!==8)
  throw err('Beantwoord alle acht quizvragen');
 const original=bank(department,track);
 const legacy=original.every(([id])=>Object.hasOwn(answers,id));
 const questions=legacy?original:selectedRows(department,track,answers);
 const cleaned={};let correctCount=0;
 for(const [id,,options,correct] of questions){
  const value=answers[id];
  if(typeof value!=='string'||!LABELS.includes(value)||
    value.length!==1||options.length!==4)throw err('Onvolledig of ongeldig quizantwoord');
  cleaned[id]=value;
  if(value===correct)correctCount++;
 }
 return {version:legacy?versionFor(department,track):variedVersion(department,track),total:questions.length,correctCount,answers:cleaned};
}
const validText=(value,min,max,label)=>{
 if(typeof value!=='string'||value.trim().length<min||value.trim().length>max||
  /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))throw err(label+' moet '+min+'–'+max+' tekens bevatten');
 return value.trim();
};
export function countIntroductionSentences(input){
 if(typeof input!=='string')return 0;
 return input.trim().split(/(?<=[.!?])\s+|\n+/u)
  .filter(part=>part.trim().split(/\s+/).filter(Boolean).length>=3).length;
}
export function cleanInteractiveApplication(body,department,track){
 if(body?.trainingWilling!==true&&body?.trainingWilling!==false)
  throw err('Kies JA of NEE bij de verplichte opleidingsbereidheid');
 const level=body?.trainingWilling===false&&!body.experienceLevel?'not_provided':body?.experienceLevel;
 if(!['none','limited','experienced','not_provided'].includes(level)||
  (body.trainingWilling===true&&level==='not_provided'))throw err('Kies je ervaringsniveau');
 // A candidate who explicitly refuses mandatory training should not need
 // to complete an irrelevant knowledge test before the refusal is logged.
 const quiz=body.trainingWilling===false?null:
  evaluateApplicationAnswers(department,body.quizAnswers,track);
 const full=body.trainingWilling===true;
 const key=track||department,prompts=applicationScenarioPrompts[key]||[];
 const provided=body.scenarioId;
 let index=0;
 if(full&&provided!==undefined&&provided!==null){
  index=prompts.findIndex((_,i)=>provided===key+'-v1-'+(i+1));
  if(index<0)throw err('Ongeldige scenarioreferentie voor deze categorie');
 }
 const prompt=full?prompts[index]:null;
 const scenario=prompt?{prompt,answer:validText(body?.scenarioAnswer,30,2000,'Scenarioantwoord'),
  ...(provided?{id:provided}: {})}:null;
 const age=full?body.applicantAge:null;
 if(full&&(!Number.isSafeInteger(age)||age<1||age>120))
  throw err('Vul je leeftijd in als geheel getal tussen 1 en 120');
 const introduction=full?validText(body?.introduction,70,2500,'Voorstelling'):'';
 if(full&&countIntroductionSentences(introduction)<5)
  throw err('Stel jezelf voor in minstens vijf volledige zinnen');
 const younger=full?body.followsYoungerLeader:null;
 const hierarchy=full?body.respectsHierarchy:null;
 if(full&&(typeof younger!=='boolean'||typeof hierarchy!=='boolean'))
  throw err('Beantwoord beide vragen over hiërarchie met JA of NEE');
 return {
  applicantName:validText(body?.applicantName,2,90,'Naam'),
  applicantAge:age,introduction,followsYoungerLeader:younger,
  respectsHierarchy:hierarchy,
  trainingWilling:body.trainingWilling,
  experienceLevel:level,
  experienceDetails:validText(body?.experienceDetails||'',0,1500,'Ervaring'),
  expectations:validText(body?.expectations||'',0,1200,'Verwachtingen'),
  strengths:validText(body?.strengths||'',0,1200,'Sterke punten'),
  quiz,scenario
 };
}
export const TRAINING_REFUSAL_REASON='Automatisch geweigerd: kandidaat heeft NEE geantwoord op de verplichte opleidingsbereidheid. Een opleiding volgen is een toelatingsvoorwaarde.';
