/* PromptForge engine v3.1 (bigger spell fixer, fix() skips code/URLs/paths). Browser + Node.
   Stage 1 (local, instant): spell fix -> clean filler -> intent -> slots -> domain safety -> plain prose.
   Stage 2 (optional AI): metaPrompt() asks any LLM to rewrite; finish() cleans reply and adds your content. */
(function (root) {
  const FILLER = /\b(please|pls|plz|kindly|can you|could you|would you|i want you to|i would like you to|i would like to|i want to|i need you to|i need|help me to|help me|just|basically|actually|really|very|hey|hi|hello|thanks|thank you|um|uh)\b[,.!]?\s*/gi;
  const GENERIC_ROLE = /\bact as (an? )?((expert|helpful|professional|smart)\s+)?(assistant|ai|expert)\b[.,:]?\s*/gi;
  const TYPOS = { deise:'disease', diseas:'disease', desease:'disease', diesease:'disease', deseas:'disease', dieses:'diseases', helth:'health', pateint:'patient', patint:'patient', paitent:'patient', symtom:'symptom', symtoms:'symptoms', sypmtoms:'symptoms', hospitel:'hospital', docter:'doctor', recieve:'receive', wich:'which', teh:'the', aplication:'application', websit:'website', summerize:'summarize', sumarize:'summarize', explian:'explain', wirte:'write', progam:'program', fucntion:'function', datbase:'database', pyhton:'python', javscript:'javascript', machien:'machine', lerning:'learning', predcit:'predict', predicton:'prediction', medecine:'medicine', medicin:'medicine', diagnoss:'diagnosis', diagnosys:'diagnosis',
    adn:'and', taht:'that', thier:'their', theyre:"they're", wiht:'with', whit:'with', form:'form', abuot:'about', becuase:'because', becasue:'because', beacuse:'because', bcoz:'because', definately:'definitely', definitly:'definitely', seperate:'separate', occured:'occurred', untill:'until', wierd:'weird', freind:'friend', beleive:'believe', acheive:'achieve', calender:'calendar', comming:'coming', writting:'writing', runing:'running', begining:'beginning', existance:'existence', enviroment:'environment', goverment:'government', immediatly:'immediately', independant:'independent', knowlege:'knowledge', neccessary:'necessary', necesary:'necessary', occassion:'occasion', persistant:'persistent', posible:'possible', possibel:'possible', prefered:'preferred', probly:'probably', recomend:'recommend', reccomend:'recommend', refered:'referred', relevent:'relevant', responsability:'responsibility', succesful:'successful', successfull:'successful', suprise:'surprise', tommorow:'tomorrow', tomorow:'tomorrow', tounge:'tongue', truely:'truly', usefull:'useful', whereever:'wherever', wich:'which', yeild:'yield',
    dont:"don't", doesnt:"doesn't", didnt:"didn't", isnt:"isn't", arent:"aren't", wasnt:"wasn't", werent:"weren't", couldnt:"couldn't", shouldnt:"shouldn't", wouldnt:"wouldn't", havent:"haven't", hasnt:"hasn't", thats:"that's", whats:"what's", heres:"here's", handels:'handles', handel:'handle',
    pls:'please', plz:'please', thx:'thanks', wanna:'want to', gonna:'going to',
    functon:'function', fuction:'function', funtion:'function', varible:'variable', vairable:'variable', varaible:'variable', arguement:'argument', paramter:'parameter', parmeter:'parameter', libary:'library', libraray:'library', pacakge:'package', packge:'package', pakage:'package', serer:'server', sevrer:'server', sever:'sever', requets:'request', reqest:'request', respone:'response', repsonse:'response', reponse:'response', databse:'database', databas:'database', tabel:'table', colum:'column', culumn:'column', qurey:'query', quary:'query', authentification:'authentication', authentification:'authentication', autentication:'authentication', pasword:'password', passwrod:'password', passowrd:'password', usrname:'username', usernmae:'username', logn:'login', registeration:'registration', registraion:'registration',
    cofig:'config', confg:'config', configration:'configuration', configuraton:'configuration', instal:'install', insatll:'install', isntall:'install', intall:'install', dependancy:'dependency', dependancies:'dependencies', depedency:'dependency', compatable:'compatible', compatability:'compatibility', implment:'implement', implemet:'implement', implementaion:'implementation', impelment:'implement', develope:'develop', devlop:'develop', developement:'development', developper:'developer', devloper:'developer', debuging:'debugging', debbug:'debug', debgu:'debug', erorr:'error', eror:'error', errro:'error', errors_:'errors', excpetion:'exception', exeption:'exception', excption:'exception', stirng:'string', strnig:'string', sting:'sting', integar:'integer', inetger:'integer', boolen:'boolean', bolean:'boolean', arry:'array', aray:'array', arrray:'array', objet:'object', obect:'object', ojbect:'object', classs:'class', calss:'class', clss:'class', methd:'method', mehtod:'method', retrun:'return', reutrn:'return', rerturn:'return', retun:'return', improt:'import', imprt:'import', exprot:'export', exoprt:'export', compnent:'component', componet:'component', componenet:'component', templete:'template', tempalte:'template', frontned:'frontend', fronend:'frontend', backned:'backend', bakend:'backend', responsve:'responsive', resposive:'responsive', reponsive:'responsive', animaton:'animation', animtion:'animation', anamation:'animation', optimze:'optimize', optimise:'optimise', optimizaton:'optimization', perfomance:'performance', performace:'performance', peformance:'performance', securty:'security', secuirty:'security', vulnerabilty:'vulnerability', vunerability:'vulnerability', algoritm:'algorithm', algorith:'algorithm', algorthm:'algorithm', algorithim:'algorithm', complexty:'complexity', compleity:'complexity', statisitcs:'statistics', statistcs:'statistics', analize:'analyze', analyse:'analyse', analysys:'analysis', analisys:'analysis', anaylsis:'analysis', summery:'summary', sumary:'summary', desciption:'description', discription:'description', descripton:'description', documention:'documentation', documentaion:'documentation', docuemnt:'document', documnet:'document', documet:'document', exmaple:'example', exampel:'example', exapmle:'example', exmple:'example', exaplain:'explain', explane:'explain', explaination:'explanation', explnation:'explanation', tutorail:'tutorial', tutoral:'tutorial', beginer:'beginner', begginer:'beginner', begineer:'beginner', diffrent:'different', diffrence:'difference', differnce:'difference', diferent:'different', simpel:'simple', simplier:'simpler', quikly:'quickly', quickyl:'quickly', realy:'really', reallly:'really', actualy:'actually', actully:'actually', basicly:'basically', basiclly:'basically', especialy:'especially', specialy:'specially', specfic:'specific', specifc:'specific', speficic:'specific', requirment:'requirement', requirments:'requirements', requrement:'requirement', reuirement:'requirement', informaton:'information', infomation:'information', informtion:'information', infromation:'information', mesage:'message', messge:'message', mssage:'message', massage:'message', emial:'email', emal:'email', eamil:'email', adress:'address', addres:'address', adresss:'address', numbr:'number', nubmer:'number', numer:'number', wrod:'word', wrods:'words', sentance:'sentence', sentense:'sentence', paragragh:'paragraph', paragrah:'paragraph', langauge:'language', langage:'language', languge:'language', lanugage:'language', tranlate:'translate', transalte:'translate', trasnlate:'translate', tranlation:'translation', convrt:'convert', covert:'covert', conver:'convert', genrate:'generate', generat:'generate', genarate:'generate', genreate:'generate', creat:'create', craete:'create', crate:'crate', cretae:'create', buidl:'build', bulid:'build', biuld:'build', buld:'build', mkae:'make', maek:'make', amke:'make', chnage:'change', chagne:'change', chnge:'change', updat:'update', upadte:'update', udpate:'update', delte:'delete', deleet:'delete', dleete:'delete', remvoe:'remove', remov:'remove', reomve:'remove', serach:'search', saerch:'search', seach:'search', fidn:'find', fnid:'find', shwo:'show', sohw:'show', dispaly:'display', dispay:'display', disply:'display', prnt:'print', pirnt:'print', prit:'print', opne:'open', oepn:'open', clsoe:'close', clos:'close', sav:'save', sve:'save', loda:'load', laod:'load', downlaod:'download', downlod:'download', dowload:'download', uplaod:'upload', uplod:'upload', imge:'image', iamge:'image', immage:'image', pictrue:'picture', pitcure:'picture', vidoe:'video', vedio:'video', audoi:'audio', autio:'audio', phot:'photo', fiel:'file', flie:'file', fle:'file', foler:'folder', foldr:'folder', fodler:'folder', direcotry:'directory', directry:'directory', diretory:'directory', porject:'project', projct:'project', prject:'project', proejct:'project', webiste:'website', wesite:'website', webstie:'website', wbsite:'website', pgae:'page', paeg:'page', buton:'button', buttn:'button', bttn:'button', menue:'menu', mneu:'menu', colour:'colour', colr:'color', clor:'color', backgound:'background', backgroud:'background', bakground:'background', backgrond:'background', widht:'width', witdh:'width', heigth:'height', hieght:'height', heigt:'height', margn:'margin', pading:'padding', paddng:'padding', borer:'border', bordr:'border', shdow:'shadow', shaodw:'shadow', gradiant:'gradient', gradent:'gradient', transparant:'transparent', transperent:'transparent', centre:'centre', cneter:'center', cetner:'center', alighn:'align', aling:'align', aliign:'align', layuot:'layout', lyout:'layout', alyout:'layout', fotter:'footer', foter:'footer', heder:'header', haeder:'header', navgation:'navigation', navigaton:'navigation', naviation:'navigation', sidbar:'sidebar', sidebr:'sidebar', dashbord:'dashboard', dashbaord:'dashboard', dashbaord:'dashboard', calculater:'calculator', calcualtor:'calculator', calculator_:'calculator', chatbto:'chatbot', chatbt:'chatbot', assitant:'assistant', asistant:'assistant', assistent:'assistant', artifical:'artificial', artifcial:'artificial', inteligence:'intelligence', intelligance:'intelligence', inteligent:'intelligent', neurl:'neural', nueral:'neural', nework:'network', netwrok:'network', netwok:'network', modle:'model', moedl:'model', mdoel:'model', trian:'train', trainig:'training', traning:'training', datset:'dataset', dataet:'dataset', daatset:'dataset', accurcy:'accuracy', acuracy:'accuracy', accuarcy:'accuracy', precison:'precision', presicion:'precision', visualizaton:'visualization', visulization:'visualization', visualisation:'visualisation', grpah:'graph', garph:'graph', grap:'graph', chrat:'chart', cahrt:'chart', tabl:'table', reprot:'report', repot:'report', reoprt:'report', presentaion:'presentation', presenation:'presentation', presntation:'presentation', slidse:'slides', sldies:'slides', resum:'resume', reusme:'resume', cv_:'cv', carrer:'career', carear:'career', intervew:'interview', intreview:'interview', inteview:'interview', buisness:'business', busness:'business', bussiness:'business', buisiness:'business', compnay:'company', compay:'company', comapny:'company', custmer:'customer', costumer:'customer', custome:'customer', prodcut:'product', porduct:'product', prodect:'product', servce:'service', sevice:'service', serivce:'service', markting:'marketing', marketng:'marketing', maketing:'marketing', financal:'financial', finacial:'financial', finnacial:'financial', acount:'account', acccount:'account', accont:'account', paymnet:'payment', paymet:'payment', paiment:'payment', inovice:'invoice', invoce:'invoice', recipt:'receipt', reciept:'receipt', recepit:'receipt', studnet:'student', sudent:'student', studen:'student', techer:'teacher', teachr:'teacher', teahcer:'teacher', scool:'school', schol:'school', colege:'college', collage:'college', univeristy:'university', universty:'university', univercity:'university', couse:'course', cours:'course', corse:'course', excersise:'exercise', exercize:'exercise', excercise:'exercise', assigment:'assignment', assignement:'assignment', asignment:'assignment', homwork:'homework', homeowrk:'homework', quesiton:'question', questoin:'question', quetion:'question', qustion:'question', anwser:'answer', answr:'answer', aswer:'answer', ansewr:'answer', probelm:'problem', problm:'problem', porblem:'problem', prolem:'problem', soluton:'solution', solutoin:'solution', sloution:'solution', resut:'result', reuslt:'result', resutl:'result', outpt:'output', ouput:'output', outptu:'output', inptu:'input', inpt:'input', inupt:'input', ned:'need', nede:'need', wnat:'want', waht:'what', whta:'what', hwo:'how', hwat:'what', wnhat:'what', whn:'when', wehn:'when', wher:'where', wheer:'where', whcih:'which', whihc:'which', wihch:'which', woudl:'would', wuold:'would', shoudl:'should', shuold:'should', coudl:'could', cuold:'could', baout:'about', aobut:'about', abotu:'about', thnak:'thank', thanx:'thanks', thankyou:'thank you', tahnks:'thanks', helo:'hello', hlelo:'hello', helllo:'hello', gud:'good', godo:'good', gerat:'great', graet:'great', grat:'great', nicee:'nice', bettr:'better', beter:'better', bset:'best', bst:'best', wrost:'worst', mroe:'more', moer:'more', moree:'more', lses:'less', som:'some', soem:'some', smoe:'some', anyhting:'anything', anythng:'anything', anythig:'anything', everyting:'everything', evrything:'everything', everythign:'everything', somthing:'something', somehting:'something', somethng:'something', nothign:'nothing', nohting:'nothing', peopel:'people', poeple:'people', peple:'people', pepole:'people', thign:'thing', thgin:'thing', thng:'thing', thigns:'things', thngs:'things', timee:'time', tiem:'time', tmie:'time', yaer:'year', yeer:'year', mnth:'month', mont:'month', wekk:'week', weke:'week', todya:'today', tody:'today', toady:'today', tonigth:'tonight', tonihgt:'tonight', yesturday:'yesterday', yesterady:'yesterday', yestarday:'yesterday', alwasy:'always', alawys:'always', alays:'always', nevr:'never', neer:'never', somtimes:'sometimes', sometmes:'sometimes', sometims:'sometimes', usualy:'usually', usally:'usually', ususally:'usually', maybee:'maybe', mabye:'maybe', mayeb:'maybe', perhapse:'perhaps', pehaps:'perhaps', prehaps:'perhaps', alot:'a lot', alos:'also', aslo:'also', laso:'also', agian:'again', agin:'again', aagin:'again', anohter:'another', anther:'another', anoter:'another', otehr:'other', ohter:'other', oher:'other', ther:'there', tehre:'there', thre:'there', thn:'then', tehn:'then', thne:'then', thna:'than', tahn:'than', ehre:'here', hree:'here', wiht:'with', wtih:'with', wth:'with', witout:'without', withotu:'without', wihout:'without', fro:'for', fo:'of', ot:'to', si:'is', ti:'it', ni:'in', ofr:'for', fomr:'from', form_:'from', fron:'from', frmo:'from', thsi:'this', tihs:'this', htis:'this', thsi:'this', htat:'that', tath:'that', thta:'that', yuo:'you', yoou:'you', yuor:'your', yoru:'your', youre:"you're", ur:'your', teh:'the', hte:'the', th:'the', na:'and', nad:'and', anf:'and', amd:'and', ans:'and', hav:'have', ahve:'have', hvae:'have', haev:'have', hae:'have', bee:'been', bene:'been', beeen:'been', wsa:'was', wass:'was', wer:'were', whre:'were', becomeing:'becoming', makeing:'making', takeing:'taking', useing:'using', usng:'using', gettting:'getting', gettng:'getting', puttting:'putting', settting:'setting', settng:'setting', runnig:'running', runnng:'running', workng:'working', workig:'working', wokring:'working', wroking:'working', lookng:'looking', lookig:'looking', loking:'looking', tryng:'trying', tring:'trying', trrying:'trying', doign:'doing', doin:'doing', dooing:'doing', goign:'going', goin:'going', gonig:'going', comeing:'coming', givng:'giving', gving:'giving', geting:'getting', seting:'setting', puting:'putting', swiming:'swimming', reading_:'reading', writting:'writing', writng:'writing', wrting:'writing', typng:'typing', tpying:'typing', coding_:'coding', codng:'coding', codig:'coding', progamming:'programming', programing:'programming', programmng:'programming', progrmaming:'programming', developing_:'developing', desing:'design', dsign:'design', desgin:'design', designe:'design', desinger:'designer', desiner:'designer', architectur:'architecture', architeture:'architecture', archtecture:'architecture', arcitecture:'architecture', infrastrcture:'infrastructure', infrastucture:'infrastructure', deploymnt:'deployment', deplyment:'deployment', deploymet:'deployment', delpoy:'deploy', deploi:'deploy', diployment:'deployment', hostng:'hosting', hostin:'hosting', domian:'domain', domian:'domain', doamin:'domain', certifcate:'certificate', certficate:'certificate', cetificate:'certificate', encyption:'encryption', encrption:'encryption', encrytion:'encryption', ecnryption:'encryption', decyption:'decryption', tokn:'token', toekn:'token', tokne:'token', sesion:'session', sesssion:'session', seesion:'session', cooky:'cookie', cokie:'cookie', cookei:'cookie', cahce:'cache', cach:'cache', caceh:'cache', memroy:'memory', memry:'memory', memmory:'memory', stoarge:'storage', storge:'storage', stroage:'storage', backup_:'backup', bakcup:'backup', bckup:'backup', restor:'restore', resotre:'restore', retore:'restore', migraton:'migration', migraiton:'migration', migrtion:'migration', versoin:'version', verison:'version', vesion:'version', relese:'release', relaese:'release', realease:'release', brnach:'branch', barnch:'branch', brach:'branch', comit:'commit', comitt:'commit', commt:'commit', mrege:'merge', megre:'merge', merg:'merge', repostiory:'repository', repositry:'repository', reposatory:'repository', respository:'repository', resposity:'repository', pul:'pull', psuh:'push', pussh:'push', fok:'fork', clne:'clone', colne:'clone', cloen:'clone', isue:'issue', isseu:'issue', issuse:'issues', ticet:'ticket', tikcet:'ticket', tciket:'ticket', fature:'feature', featrue:'feature', feture:'feature', feautre:'feature', bgu:'bug', buug:'bug', bugg:'bug', crahs:'crash', carsh:'crash', crsh:'crash', freez:'freeze', frezze:'freeze', frezee:'freeze', slwo:'slow', sloww:'slow', fsat:'fast', fastr:'faster', slowr:'slower', loadding:'loading', loadng:'loading', laoding:'loading', timout:'timeout', tiemout:'timeout', timeot:'timeout', tmeout:'timeout', retrey:'retry', retyr:'retry', rtry:'retry', faild:'failed', faield:'failed', fialed:'failed', faling:'failing', failng:'failing', succes:'success', sucess:'success', suceess:'success', sucess_:'success', warnig:'warning', waring:'warning', wanring:'warning', infro:'info', ifno:'info', ifnormation:'information' };
  delete TYPOS.form; delete TYPOS.sever; delete TYPOS.sting; delete TYPOS.crate; delete TYPOS.covert; delete TYPOS.centre; delete TYPOS.colour; delete TYPOS.optimise; delete TYPOS.analyse; delete TYPOS.visualisation; delete TYPOS.lets; delete TYPOS.th; delete TYPOS.ot; delete TYPOS.fo; delete TYPOS.si; delete TYPOS.ti; delete TYPOS.ni; delete TYPOS.na; delete TYPOS.fro; delete TYPOS.som; delete TYPOS.sav; delete TYPOS.sve; delete TYPOS.clos; delete TYPOS.ned; delete TYPOS.gud; delete TYPOS.phot; delete TYPOS.mont; delete TYPOS.hae; delete TYPOS.bee; delete TYPOS.wer; delete TYPOS.pul; delete TYPOS.fok; delete TYPOS.ur; delete TYPOS.thx; delete TYPOS.gonna; delete TYPOS.wanna; delete TYPOS.pls; delete TYPOS.plz; delete TYPOS.warnig; delete TYPOS.heres; delete TYPOS.thats; delete TYPOS.whats;
  Object.keys(TYPOS).forEach(k => { if (/[_]/.test(k) || TYPOS[k] === k) delete TYPOS[k]; });
  const VOCAB = ('disease health patient symptom hospital doctor medicine diagnosis application website database python javascript typescript function program machine learning predict prediction summarize explain receive ' +
    'because separate definitely necessary environment government knowledge different difference example question answer problem solution project design develop developer development debug error exception string integer boolean array object class method return import export component template frontend backend responsive animation optimize performance security vulnerability algorithm complexity statistics analysis summary description documentation tutorial beginner language translate generate create build change update delete remove search display download upload folder directory button background width height margin padding border shadow gradient transparent layout footer header navigation sidebar dashboard calculator chatbot assistant artificial intelligence neural network model training dataset accuracy precision visualization graph report presentation business company customer product service marketing account payment invoice receipt student teacher school college university course exercise assignment homework quality quantity message password username authentication registration configuration install dependency compatible implement variable argument parameter library package server request response column query table session cookie storage memory migration version release branch commit merge repository feature crash loading timeout success warning information interface structure feedback schedule calendar weather location address number sentence paragraph content company website email image picture video audio photo restaurant portfolio landing tracker planner timetable attendance grade').split(' ');
  const VSET = new Set(VOCAB);
  const INTENTS = [
    ['fix', /\b(fix|bug|buggy|debug|broken|crash\w*|not working|exception|traceback|stack ?trace|error)\b/i],
    ['summarize', /\b(summar\w*|tl;?dr|shorten|key points)\b/i],
    ['build', /\b(make|build|create|develop|design|write)\b(?:\s+\w+){0,3}\s+(tool|app|website|web ?page|page|application|system|platform|software|dashboard|bot|game|calculator|form|portfolio)\b|\b(make|build|create|develop|design)\b[\s\S]*\b(tool|app|website|application|system|platform|software|dashboard|bot)\b/i],
    ['code', /\b(code|function|bug|error|fix|debug|api|script|python|javascript|typescript|java|react|sql|class|program|refactor|test|html|css)\b/i],
    ['data', /\b(data|csv|excel|chart|analy\w*|dataset|sheet)\b/i],
    ['write', /\b(write|email|essay|blog|post|letter|story|caption|article|resume|cover letter)\b/i],
    ['plan', /\b(plan|roadmap|schedule|strategy|checklist|how to)\b/i],
    ['explain', /\b(explain|what is|what's|how does|why|teach|learn|difference|meaning)\b/i]
  ];
  const P = {
    build:     { role: 'a senior software architect', input: false, step: 'Define the core features and the data it needs before writing code.', fmt: 'Return a short plan, then working code.', fmtCs: 'Return a short plan, then the code.' },
    fix:       { role: 'a senior software engineer', input: true,  step: 'Find the root cause before changing code, and keep the change minimal.', fmt: 'Return the fixed code and one line on why it works.', fmtCs: 'Return only the changed code.' },
    code:      { role: 'a senior software engineer', input: false, step: 'Handle edge cases and invalid input.', fmt: 'Return working code, then one line on how to run it.', fmtCs: 'Return only the code.' },
    summarize: { role: 'a precise editor',          input: true,  step: 'Use only facts from the text.', fmt: 'Most important first.' },
    data:      { role: 'a data analyst',            input: true,  step: 'State assumptions, then compute before concluding.', fmt: 'Findings first, then the method.' },
    write:     { role: 'a professional writer',     input: false, step: 'Lead with the main point.', fmt: 'Return the final text only.' },
    plan:      { role: 'a pragmatic planner',       input: false, step: 'Order steps by dependency.', fmt: 'One line per step.' },
    explain:   { role: 'a clear teacher',           input: false, step: 'Start with the core idea in one sentence.', fmt: 'Short answer first, then one example.' },
    general:   { role: 'an expert assistant',       input: false, step: '', fmt: '' }
  };
  const HEALTH = /\b(health\w*|patient\w*|disease\w*|symptom\w*|medical|medicine|doctor\w*|hospital\w*|diagnos\w*)\b/i;
  const SAFETY = 'It must not claim a diagnosis: show possible conditions with a clear disclaimer, and tell the user to see a doctor for serious symptoms.';
  const LANGS = 'python|javascript|typescript|java|c\\+\\+|c#|go|rust|php|ruby|swift|kotlin|sql|html|css|react|node|hindi|english|spanish|french|german|marathi';
  const STYLE = {
    chatgpt: 'plain sentences',
    claude: 'plain sentences; any text the user supplies later goes inside <input> tags',
    codescale: 'code focused; ask for the changed code only'
  };

  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    return d[a.length][b.length];
  }
  function swapped(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length - 1; i++) if (a[i] !== b[i]) return a[i] === b[i+1] && a[i+1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
    return false;
  }
  function guess(l) {
    if (l.length < 5 || VSET.has(l) || VSET.has(l.replace(/(e?s|ed|ing)$/, ''))) return null;
    const hit = VOCAB.filter(v => v[0] === l[0] && !l.startsWith(v) && !v.startsWith(l) && Math.abs(v.length - l.length) <= 1 && v.replace(/s/g, 'z') !== l.replace(/s/g, 'z') && (swapped(l, v) || (v.length >= 8 && lev(l, v) === 1)));
    return hit.length === 1 ? hit[0] : null;
  }
  const KEEP = /```[\s\S]*?```|`[^`\n]*`|https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w.-]+|<[^>\n]+>|[\w.\/\\:-]*[\/\\._\d][\w.\/\\:-]*|[A-Za-z]+(?:'[A-Za-z]+)?/g;
  /* fix(text): spelling fixes that skip code, URLs, paths, emails, tags, CamelCase and ACRONYMS. Returns { text, fixes:[[from,to],...] } */
  function fix(t) {
    const fixes = [];
    const text = String(t == null ? '' : t).replace(KEEP, w => {
      if (!/^[A-Za-z]+(?:'[A-Za-z]+)?$/.test(w)) return w;
      if (w.length > 1 && w === w.toUpperCase()) return w;
      if (/[a-z][A-Z]/.test(w)) return w;
      const l = w.toLowerCase();
      let to = Object.prototype.hasOwnProperty.call(TYPOS, l) ? TYPOS[l] : guess(l);
      if (!to || to.toLowerCase() === l) return w;
      to = w[0] === w[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to;
      fixes.push([w, to]); return to;
    });
    return { text, fixes };
  }
  const spell = t => fix(t).text;
  const clean = t => {
    let o = spell(t).replace(GENERIC_ROLE, ' ').replace(FILLER, ' ').replace(/\s+/g, ' ').trim().replace(/^(to|and)\s+/i, '');
    return o ? o[0].toUpperCase() + o.slice(1) : '';
  };
  const detect = t => { for (const [n, re] of INTENTS) if (re.test(t)) return n; return 'general'; };
  const tokens = s => {
    let n = 0;
    for (const x of (s.match(/[A-Za-z]+|\d+|\s+|[^\sA-Za-z\d]/g) || [])) {
      if (/^[A-Za-z]+$/.test(x)) n += Math.ceil(x.length / 5);
      else if (/^\d+$/.test(x)) n += Math.ceil(x.length / 3);
      else if (/^\s+$/.test(x)) n += x.includes('\n') ? 1 + Math.floor((x.length - x.lastIndexOf('\n') - 1) / 4) : (x.length > 1 ? Math.ceil(x.length / 4) : 0);
      else n += 1;
    }
    return n;
  };

  function slots(t) {
    const s = []; let m;
    if ((m = t.match(new RegExp('\\b(?:in|using|with)\\s+(' + LANGS + ')\\b', 'i')))) s.push([m[1], 'Use ' + m[1] + '.']);
    if ((m = t.match(/(\d+\s*(?:words|lines|sentences|bullets|points|minutes))/i))) s.push([m[1], 'Max ' + m[1].toLowerCase() + '.']);
    if ((m = t.match(/\b(beginner|kid|5 year old|child|expert|non-technical|student)\b/i))) s.push([m[1], 'Write for a ' + m[1].toLowerCase() + '.']);
    if ((m = t.match(/\b(formal|casual|friendly|professional|funny|polite|persuasive)\b/i))) s.push([m[1], 'Tone: ' + m[1].toLowerCase() + '.']);
    return s;
  }
  function wrap(content, target) {
    const q = '"'.repeat(3);
    return target === 'claude' ? '<input>\n' + content + '\n</input>' : target === 'codescale' ? '```\n' + content + '\n```' : q + '\n' + content + '\n' + q;
  }

  // ---- token squeeze ----
  const SAFETY_SHORT = 'No diagnosis claims. Show possible conditions with disclaimer; advise a doctor for serious symptoms.';
  const PHRASES = [[/\bin order to\b/gi, 'to'], [/\bmake sure (that )?/gi, 'ensure '], [/\bdue to the fact that\b/gi, 'because'], [/\ba number of\b/gi, 'several'], [/\b(is|be) able to\b/gi, 'can'], [/\bprior to\b/gi, 'before'], [/\butili[sz]e\b/gi, 'use'], [/\ba lot of\b/gi, 'many'], [/\bas well as\b/gi, 'and'], [/\bwith regard to\b/gi, 'about'], [/\bin the event that\b/gi, 'if'], [/\bfor the purpose of\b/gi, 'for'], [/\byou (should|must|need to|have to)\s+/gi, '']];
  const HEDGE = /\b(very|really|quite|simply|just|please|kindly|actually|basically|essentially|in fact|certainly)\b\s*/gi;
  function dedupe(text) {
    const seen = [];
    return text.split(/(?<=[.!?])\s+/).filter(sen => {
      const w = new Set(sen.toLowerCase().match(/[a-z']+/g) || []);
      if (!w.size) return true;
      for (const p of seen) { let i = 0; w.forEach(x => { if (p.has(x)) i++; }); if (i / Math.max(w.size, p.size) >= 0.8) return false; }
      seen.push(w); return true;
    }).join(' ');
  }
  function compress(t, level) {
    if (!level || level === 'off') return t;
    PHRASES.forEach(([re, to]) => { t = t.replace(re, to); });
    t = t.replace(HEDGE, '');
    if (level === 'max') t = t.replace(/\b(a|an|the)\s+/gi, '');
    t = dedupe(t).replace(/\s+/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();
    return t.replace(/(^|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase());
  }
  // Safe squeeze for pasted text/code: trailing spaces and extra blank lines. Comments only if asked.
  function cleanContent(c, o) {
    c = (c || '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    if (o && o.stripComments) {
      c = c.split('\n').filter(l => !/^\s*(\/\/|#(?!include|define|if|ifdef|ifndef|else|endif|pragma|import|!|region))/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    return c;
  }

  function compose(task, o, level, squeeze) {
    const intent = detect(task), p = P[intent], low = task.toLowerCase(), parts = [];
    if (o.role) parts.push('Act as ' + p.role + '.');
    parts.push(task.replace(/[.!?]+$/, '') + '.');
    slots(task).forEach(([key, text]) => { if (!low.includes(key.toLowerCase())) parts.push(text); });
    if (o.steps && p.step) parts.push(p.step);
    if (intent === 'build' && HEALTH.test(task)) parts.push(level === 'max' ? SAFETY_SHORT : SAFETY);
    if (o.format) { const f = o.target === 'codescale' && p.fmtCs ? p.fmtCs : p.fmt; if (f) parts.push(f); }
    if (!o.lean && o.verify) parts.push('Check your answer against the request before sending.');
    if (!o.lean && o.clarify) parts.push('If something key is missing, ask one question first.');
    let body = parts.join(level === 'off' ? (o.lean ? ' ' : '\n') : ' ');
    if (level === 'max' && !/only|no preamble/i.test(body)) body += ' No preamble or recap.';
    body = compress(body, level);
    const c = squeeze ? cleanContent(o.content, o) : (o.content || '').trim();
    return { prompt: c ? body + '\n\n' + wrap(c, o.target) : body, intent, needsInput: p.input && !c };
  }

  function build(raw, o) {
    o = Object.assign({ target: 'chatgpt', lean: true, role: false, steps: true, format: true, verify: false, clarify: false, content: '', level: 'max', stripComments: false }, o || {});
    const task = clean(raw); if (!task) return null;
    const a = compose(task, o, o.level, true), v = compose(task, o, 'off', false);
    const removed = Math.max(raw.trim().split(/\s+/).length - task.split(/\s+/).length, 0);
    return { prompt: a.prompt, verbose: v.prompt, intent: a.intent, cleaned: task, removed, needsInput: a.needsInput,
      tokensIn: tokens(raw + (o.content || '')), tokensVerbose: tokens(v.prompt), tokensOut: tokens(a.prompt) };
  }

  // Stage 2: text to send to any LLM so it rewrites the rough idea.
  function metaPrompt(raw, o) {
    o = Object.assign({ target: 'chatgpt', lean: true, content: '', level: 'max' }, o || {});
    const task = clean(raw), intent = detect(task);
    const words = o.level === 'max' ? 45 : o.level === 'light' ? 70 : (o.lean ? 90 : 180);
    return [
      'You are a prompt engineer. Rewrite the rough request below into one excellent prompt for ' + (o.target === 'claude' ? 'Claude' : o.target === 'codescale' ? 'a coding assistant' : 'ChatGPT') + '.',
      'Rules:',
      'Fix spelling and grammar. Work out what the person really means.',
      'Plain text only. No markdown headers, no bullet dashes, no square-bracket placeholders, no preface, no explanation.',
      'Say only what improves the answer: the exact goal, who it is for, inputs, expected output and format, key constraints. Skip anything generic.',
      'If the request is to build software, name the main features, the data it needs, a simple default tech stack, and ask for a short plan first, then code.',
      HEALTH.test(task) ? 'The topic is medical: the prompt must require no diagnosis claims, a disclaimer, and advice to see a doctor for serious symptoms.' : '',
      o.level === 'max' ? 'Token budget is tight. Use telegraphic style: drop articles and filler, keep the fewest tokens that keep the full meaning. Ask for a reply with no preamble or recap.' : o.level === 'light' ? 'Be concise. No filler words.' : '',
      'Keep it under ' + words + ' words. Style: ' + STYLE[o.target] + '.',
      o.content ? 'The user will attach their own text or code after your prompt. Do not invent it.' : '',
      'Return ONLY the finished prompt.',
      '',
      'Rough request: ' + raw.trim(),
      'Spelling-fixed: ' + task + ' (looks like: ' + intent + ')'
    ].filter(x => x !== '').join('\n');
  }
  function finish(text, o) {
    o = o || {};
    let t = String(text || '').replace(/^```[a-z]*\n?|\n?```$/g, '').replace(/^["“]|["”]$/g, '').trim();
    t = compress(t, o.level);
    const c = cleanContent(o.content, o);
    if (c) t += '\n\n' + wrap(c, o.target || 'chatgpt');
    return t;
  }

  const api = { build, clean, detect, tokens, metaPrompt, finish, spell, fix, compress, cleanContent };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PromptForge = api;
})(typeof window !== 'undefined' ? window : globalThis);