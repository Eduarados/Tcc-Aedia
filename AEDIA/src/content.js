export const ROLES = [
  { value: "PATIENT", label: "Paciente" },
  { value: "FAMILY", label: "Familiar" },
  { value: "CAREGIVER", label: "Cuidador" },
  { value: "PROFESSIONAL", label: "Profissional de saúde" },
];

export const MODALITIES = [
  { value: "LISTEN", label: "Escutar", description: "Ouça o estímulo e escolha a resposta.", icon: "♫" },
  { value: "NAME", label: "Nomear", description: "Observe a imagem e diga o nome em voz alta.", icon: "◉" },
  { value: "WRITE", label: "Escrever", description: "Organize as letras para formar a palavra.", icon: "✎" },
  { value: "MEMORIZE", label: "Memorizar", description: "Observe, memorize e associe o conteúdo.", icon: "▦" },
];
export const LEVELS = [
  {
    id: 1,
    title: "Fácil",
    description: "Reconhecimento de letras e palavras simples",
    color: "blue",
    categories: [
      {
        id: "alfabeto",
        name: "Alfabeto",
        description: "Letras e palavras que começam com cada letra.",
        items: [
          { id: "a", letter: "A", word: "avião", emoji: "✈️", aliases: ["avião", "aviao"], hint: "Começa com a letra A." },
          { id: "b", letter: "B", word: "bola", emoji: "⚽", aliases: ["bola"], hint: "É usada em vários esportes." },
          { id: "c", letter: "C", word: "casa", emoji: "🏠", aliases: ["casa"], hint: "É onde muitas pessoas moram." },
        ],
      },
    ],
  },
  {
    id: 2,
    title: "Médio",
    description: "Palavras e situações do cotidiano",
    color: "green",
    categories: [
      {
        id: "transporte",
        name: "Transporte",
        description: "Meios de transporte e locomoção.",
        items: [
          { id: "carro", word: "carro", emoji: "🚗", aliases: ["carro", "auto"], hint: "É menor que um ônibus e normalmente leva até cinco pessoas." },
          { id: "onibus", word: "ônibus", emoji: "🚌", aliases: ["ônibus", "onibus", "busão", "busao"], hint: "Tem muitas fileiras de assentos e costuma parar em pontos nas ruas." },
          { id: "trem", word: "trem", emoji: "🚆", aliases: ["trem"], hint: "Circula sobre trilhos." },
        ],
      },
    ],
  },
  {
    id: 3,
    title: "Difícil",
    description: "Palavras um pouco mais longas",
    color: "gold",
    categories: [
      {
        id: "objetos",
        name: "Objetos do cotidiano",
        description: "Reconhecimento e associação de objetos.",
        items: [
          { id: "telefone", word: "telefone", emoji: "☎️", aliases: ["telefone", "celular"], hint: "É usado para fazer ligações." },
          { id: "relogio", word: "relógio", emoji: "⌚", aliases: ["relógio", "relogio"], hint: "Mostra as horas." },
          { id: "chave", word: "chave", emoji: "🔑", aliases: ["chave"], hint: "É usada para abrir uma fechadura." },
        ],
      },
    ],
  },
];

export function normalizeSpeech(value = "") {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[.,!?;:]/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function differsByAtMostOneEdit(left, right) {
  if (left === right) return true;
  if (Math.abs(left.length - right.length) > 1) return false;
  if (left.length > right.length) [left, right] = [right, left];

  let leftIndex = 0;
  let rightIndex = 0;
  let edits = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      leftIndex += 1;
      rightIndex += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (left.length === right.length) {
      leftIndex += 1;
      rightIndex += 1;
    } else {
      rightIndex += 1;
    }
  }
  if (rightIndex < right.length || leftIndex < left.length) edits += 1;
  return edits <= 1;
}

export function matchesSpokenWord(transcript, item) {
  const spoken = normalizeSpeech(transcript);
  if (!spoken) return false;

  const accepted = [item.word, ...(item.aliases || [])].map(normalizeSpeech).filter(Boolean);
  const tokens = spoken.split(" ");

  return accepted.some((word) => {
    if (spoken === word || tokens.includes(word)) return true;
    if (spoken.startsWith(`${word} `) || spoken.endsWith(` ${word}`)) return true;
    if (word.length >= 5) {
      return tokens.some((token) => token.length >= 5 && differsByAtMostOneEdit(token, word));
    }
    return false;
  });
}

export function getLevel(levelId) {
  return LEVELS.find((level) => level.id === levelId) || LEVELS[0];
}

export const DOMAINS = [
  { id: "motor", name: "Motora — movimentos" },
  { id: "cognitive", name: "Cognitiva — memória e atenção" },
  { id: "sensory", name: "Sensorial — percepção" },
  { id: "communication", name: "Comunicativa — linguagem" },
];
export const TASK_MODALITY = { value: "PRACTICE", label: "Praticar", description: "Iniciar atividade", icon: "▶" };
const task = (prompt, choices, answer, cue = "", hint = "", study = "") => ({prompt, choices, answer, cue, hint, study});
const motorTasks = [
  [task("Toque no círculo.", ["○ Círculo", "□ Quadrado"], "○ Círculo", "○"), task("Toque no quadrado.", ["○ Círculo", "□ Quadrado"], "□ Quadrado", "□"), task("Toque no triângulo.", ["△ Triângulo", "○ Círculo"], "△ Triângulo", "△")],
  [task("Toque no número 2.", ["1", "2", "3"], "2"), task("Toque no número 3.", ["3", "1", "2"], "3"), task("Toque no número 1.", ["2", "3", "1"], "1")],
  [task("Toque na seta para cima.", ["← Esquerda", "↑ Cima", "→ Direita", "↓ Baixo"], "↑ Cima"), task("Toque na seta para a direita.", ["↑ Cima", "← Esquerda", "↓ Baixo", "→ Direita"], "→ Direita"), task("Toque na seta para baixo.", ["↓ Baixo", "→ Direita", "↑ Cima", "← Esquerda"], "↓ Baixo")],
];
const cognitiveTasks = [
  [task("Qual objeto você viu?", ["Copo", "Chave"], "Copo", "", "Usado para beber.", "🥛 Copo"), task("Qual animal você viu?", ["Gato", "Cachorro"], "Gato", "", "Faz miau.", "🐈 Gato"), task("Qual fruta você viu?", ["Maçã", "Banana"], "Banana", "", "É amarela.", "🍌 Banana")],
  [task("Qual número vem depois de 4?", ["3", "5", "7"], "5", "3, 4, ...", "Conte 3, depois 4 e avance mais uma unidade."), task("O que vem depois da manhã?", ["Noite", "Tarde", "Madrugada"], "Tarde", "", "É o período entre o meio-dia e a noite."), task("O que usamos para ver as horas?", ["Chave", "Relógio", "Sapato"], "Relógio", "", "Pode ficar no pulso e tem ponteiros ou números." )],
  [task("Qual era a ordem?", ["Casa, bola, chave", "Bola, casa, chave", "Chave, casa, bola"], "Casa, bola, chave", "", "A casa veio primeiro.", "🏠 Casa • ⚽ Bola • 🔑 Chave"), task("Qual número completa a sequência?", ["8", "9", "10"], "8", "2, 4, 6, ...", "Cada número aumenta duas unidades. Some 2 ao 6."), task("Qual objeto não pertence ao grupo?", ["Maçã", "Pera", "Sapato"], "Sapato", "🍎 🍐 👟", "Duas opções são frutas. Procure aquela que usamos nos pés.")],
];
const sensoryTasks = [
  [task("Escolha a figura igual.", ["○ Círculo", "□ Quadrado"], "○ Círculo", "○"), task("Escolha a figura igual.", ["△ Triângulo", "□ Quadrado"], "□ Quadrado", "□"), task("Escolha a figura igual.", ["○ Círculo", "△ Triângulo"], "△ Triângulo", "△")],
  [task("Qual objeto é igual ao da figura?", ["Copo", "Chave", "Relógio"], "Chave", "🔑"), task("Encontre a mesma sequência.", ["○ □", "□ ○", "△ ○"], "□ ○", "□ ○"), task("Escolha a seta igual.", ["↑ Cima", "→ Direita", "↓ Baixo"], "→ Direita", "→")],
  [task("Encontre a sequência igual.", ["○ △ □", "□ ○ △", "○ □ △"], "○ △ □", "○ △ □"), task("Qual figura é diferente?", ["○ Círculo", "□ Quadrado", "△ Triângulo"], "□ Quadrado", "○ ○ □ ○"), task("Qual símbolo aparece duas vezes?", ["○ Círculo", "□ Quadrado", "△ Triângulo"], "△ Triângulo", "△ ○ □ △")],
];
export function domainCategories(level, domain) {
  const definitions = {
    motor: ["Coordenação por toque", "Selecione alvos sem pressa.", motorTasks],
    cognitive: ["Memória e raciocínio", "Observe, lembre e escolha.", cognitiveTasks],
    sensory: ["Percepção visual", "Identifique figuras e padrões.", sensoryTasks],
  };
  const selected = definitions[domain];
  const categories = selected ? [{ id: `${domain}-${level}`, name: selected[0], description: selected[1], tasks: selected[2][level - 1] }] : [];
  if (domain === "sensory") {
    const sets = [["A", "B", "C"], ["casa", "mesa", "bola"], ["telefone", "computador", "geladeira"]];
    const words = sets[level - 1];
    categories.push({id: `hearing-${level}`, name: "Percepção auditiva", description: "Ouça e identifique letras e palavras.", tasks: words.map((sound, i) => ({...task("O que você ouviu?", [...words.slice(i), ...words.slice(0,i)].reverse(), sound), sound}))});
  }
  return categories;
}

const vocabulary = (id, name, entries) => ({id, name, description: `Palavras de ${name.toLowerCase()}.`, items: entries.map(([word, emoji, hint], index) => ({id: `${id}-${index}`, word, emoji, hint}))});
LEVELS[0].categories.push(vocabulary("frutas", "Frutas", [["maçã", "🍎", "Pode ser vermelha."], ["banana", "🍌", "Tem casca amarela."], ["uva", "🍇", "Cresce em cachos."], ["pera", "🍐", "Tem formato arredondado na base."]]));
LEVELS[0].categories.push(vocabulary("animais", "Animais", [["gato", "🐈", "Faz miau."], ["cachorro", "🐕", "Faz au-au."], ["peixe", "🐟", "Vive na água."], ["pássaro", "🐦", "Tem asas."]]));
LEVELS[1].categories.push(vocabulary("casa", "Casa", [["copo", "🥛", "Usado para beber."], ["cadeira", "🪑", "Usada para sentar."], ["cama", "🛏️", "Usada para descansar."], ["panela", "🍳", "Usada para cozinhar."]]));
LEVELS[1].categories.push(vocabulary("roupas", "Roupas", [["camisa", "👕", "Usada no tronco."], ["sapato", "👞", "Usado nos pés."], ["calça", "👖", "Cobre as pernas."], ["chapéu", "👒", "Usado na cabeça."]]));
LEVELS[2].categories.push(vocabulary("cotidiano", "Cotidiano", [["geladeira", "🧊", "Conserva alimentos frios."], ["computador", "💻", "Usado para acessar informações."], ["sombrinha", "☂️", "Protege da chuva."], ["escova", "🪥", "Usada para limpar os dentes."]]));

const alphabet = [["D", "dado", "🎲"], ["E", "elefante", "🐘"], ["F", "flor", "🌷"], ["G", "gato", "🐈"], ["H", "helicóptero", "🚁"], ["I", "ilha", "🏝️"], ["J", "janela", "🪟"], ["K", "kiwi", "🥝"], ["L", "lua", "🌙"], ["M", "maçã", "🍎"], ["N", "navio", "🚢"], ["O", "ovo", "🥚"], ["P", "pato", "🦆"], ["Q", "queijo", "🧀"], ["R", "relógio", "⌚"], ["S", "sapato", "👞"], ["T", "trem", "🚆"], ["U", "uva", "🍇"], ["V", "vaca", "🐄"], ["W", "waffle", "🧇"], ["X", "xadrez", "♟️"], ["Y", "yak", "🐂"], ["Z", "zebra", "🦓"]];
LEVELS[0].categories[0].items.push(...alphabet.map(([letter, word, emoji]) => ({id: letter.toLowerCase(), letter, word, emoji, hint: `Começa com a letra ${letter}.`}))); 

const extraWords = [
 ['alimentos','Alimentos',[['arroz','🍚','É um grão comum nas refeições.'],['pão','🍞','Pode ser feito com farinha.'],['ovo','🥚','Tem casca.'],['queijo','🧀','É feito com leite.'],['cenoura','🥕','É uma raiz geralmente laranja.'],['tomate','🍅','É usado em saladas.'],['milho','🌽','Tem grãos amarelos.'],['batata','🥔','Pode ser cozida ou assada.'],['melancia','🍉','Tem polpa vermelha.'],['limão','🍋','Tem sabor azedo.'],['morango','🍓','É vermelho e pequeno.'],['abacaxi','🍍','Tem uma coroa de folhas.']]],
 ['natureza','Natureza',[['sol','☀️','Ilumina o dia.'],['lua','🌙','É vista no céu à noite.'],['flor','🌷','Tem pétalas.'],['árvore','🌳','Tem tronco e galhos.'],['nuvem','☁️','Fica no céu.'],['chuva','🌧️','É água que cai do céu.'],['montanha','⛰️','É uma elevação do terreno.'],['estrela','⭐','Brilha no céu.'],['folha','🍃','Cresce em plantas.'],['rio','🏞️','Tem água corrente.']]],
 ['objetos-extra','Objetos',[['livro','📕','Tem páginas.'],['lápis','✏️','Serve para escrever.'],['tesoura','✂️','Serve para cortar.'],['martelo','🔨','Serve para bater pregos.'],['óculos','👓','Ajudam a enxergar.'],['mochila','🎒','Carrega objetos nas costas.'],['garrafa','🍼','É um recipiente para líquidos.'],['envelope','✉️','Guarda uma carta.'],['lanterna','🔦','Ilumina lugares escuros.'],['vassoura','🧹','Serve para varrer.'],['balde','🪣','Pode transportar água.'],['espelho','🪞','Reflete a imagem.']]],
 ['profissoes','Profissões',[['professor','🧑‍🏫','Ensina estudantes.'],['cozinheiro','🧑‍🍳','Prepara refeições.'],['bombeiro','🧑‍🚒','Ajuda em incêndios.'],['agricultor','🧑‍🌾','Cultiva alimentos.'],['mecânico','🧑‍🔧','Conserta máquinas.'],['cientista','🧑‍🔬','Investiga fenômenos.'],['artista','🧑‍🎨','Cria obras de arte.'],['astronauta','🧑‍🚀','Viaja ao espaço.']]],
 ['locais','Lugares',[['hospital','🏥','Lugar de atendimento à saúde.'],['escola','🏫','Lugar de estudo.'],['biblioteca','📚','Lugar para consultar livros.'],['farmácia','💊','Lugar onde se obtêm medicamentos.'],['aeroporto','🛫','Lugar de embarque em aviões.'],['restaurante','🍽️','Lugar para fazer refeições.'],['estádio','🏟️','Lugar de eventos esportivos.'],['cinema','🎬','Lugar para assistir filmes.']]]
];
for (const [id,name,entries] of extraWords) for (const level of LEVELS) {
  const words=level.id===1?entries.slice(0,6):level.id===2?entries:entries.filter(([word])=>word.length>=5);
  if(words.length>=3) level.categories.push(vocabulary(`${id}-${level.id}`,name,words));
}
const makeTask=(prompt,choices,answer,hint,cue='',study='')=>({prompt,choices,answer,hint,cue,study});
const shapes=['○','□','△','◇','☆','＋','×','♥'];
function variedTasks(level,domain) {
  const count=level+1;
  const sets=[];
  if(domain==='motor') {
    const tasks=[];
    for(let i=0;i<36;i++) {
      const options=Array.from({length:count},(_,j)=>shapes[(i+j)%shapes.length]);
      const answer=options[(i+Math.floor(i/8))%options.length];
      tasks.push(makeTask(`Toque no símbolo ${answer}.`,options,answer,`Procure o símbolo ${answer}.`));
    }
    const sequences=[];
    for(let i=0;i<24;i++){
      const seq=Array.from({length:level+1},(_,j)=>shapes[(i+j*(1+i%3))%shapes.length]);
      const options=[...new Set([...seq,...shapes])].slice(0,Math.max(3,level+2));
      sequences.push({...makeTask('Toque nos símbolos na ordem indicada.',options,seq[0],`Comece por ${seq[0]}. Depois siga as setas, sem pular nenhum símbolo.`,seq.join('  →  ')),sequence:seq});
    }
    sets.push(['motor-alvos','Precisão de toque',tasks],['motor-sequencia','Toques em sequência',sequences]);
  }
  if(domain==='cognitive') {
    const numbers=[], memory=[], logic=[];
    for(let i=0;i<36;i++) {
      const start=i+1, step=level===1?1:level===2?2+i%3:3+i%5;
      const terms=Array.from({length:level+2},(_,j)=>start+j*step), answer=String(start+terms.length*step);
      numbers.push(makeTask('Qual número continua a sequência?',[answer,...Array.from({length:count-1},(_,j)=>String(Number(answer)+j+1))],answer,`Some ${step} ao último número.`,terms.join(' · ')));
      const seq=Array.from({length:level+1},(_,j)=>shapes[(i+j*2)%shapes.length]);
      const answerSeq=seq.join(' '), alternatives=Array.from({length:count-1},(_,j)=>[...seq.slice(0,-1),shapes[(i+(seq.length-1)*2+j+1)%shapes.length]].join(' '));
      memory.push(makeTask('Qual sequência você viu?',[answerSeq,...alternatives],answerSeq,`A sequência começava com ${seq[0]}. Tente lembrar os símbolos seguintes.`,'',answerSeq));
      const a=i%12+1,b=i%7+1, result=level===1?a+b:level===2?a+b+3:a*b;
      logic.push(makeTask('Qual é o resultado?',[String(result),...Array.from({length:count-1},(_,j)=>String(result+j+1))],String(result),level===3?`Imagine ${a} grupos com ${b} unidades cada. Conte todas as unidades.`:level===2?`Comece em ${a}, avance ${b} unidades e depois mais 3.`:`Comece em ${a} e conte mais ${b} unidades, uma de cada vez.`,level===1?`${a} + ${b}`:level===2?`${a} + ${b} + 3`:`${a} × ${b}`));
    }
    sets.push(['cognitive-numeros','Sequências numéricas',numbers],['cognitive-memoria','Memória visual',memory],['cognitive-calculo','Cálculo cotidiano',logic]);
  }
  if(domain==='sensory') {
    const visual=[], search=[];
    for(let i=0;i<36;i++) {
      const seq=Array.from({length:level+1},(_,j)=>shapes[(i+j)%shapes.length]), answer=seq.join(' ');
      visual.push(makeTask('Escolha a sequência igual.',[answer,...Array.from({length:count-1},(_,j)=>[...seq.slice(0,-1),shapes[(i+seq.length+j)%shapes.length]].join(' '))],answer,`Observe o primeiro símbolo (${seq[0]}) e compare os demais da esquerda para a direita.`,answer));
      const base=shapes[i%shapes.length], target=shapes[(i+1)%shapes.length], cue=Array.from({length:level+3},(_,j)=>j===i%(level+3)?target:base).join('  ');
      search.push(makeTask('Qual símbolo é diferente?',[target,base,...Array.from({length:count-2},(_,j)=>shapes[(i+j+2)%shapes.length])],target,'Procure o símbolo que aparece apenas uma vez.',cue));
    }
    sets.push(['sensory-comparar','Comparação visual',visual],['sensory-busca','Atenção visual',search]);
  }
  if(domain==='communication') {
    const entries=extraWords.flatMap(x=>x[2]);
    const questions=entries.map(([word,emoji,hint],i)=>makeTask('Qual palavra corresponde à descrição?',[word,...Array.from({length:count-1},(_,j)=>entries[(i+j+1)%entries.length][0])],word,hint,level===1?emoji:hint));
    sets.push(['communication-compreensao','Compreensão de palavras',questions]);
  }
  return sets.map(([id,name,tasks])=>({id:`${id}-${level}`,name,description:'Prática no seu ritmo',tasks}));
}
export function courseCategories(level,domain) {
  const base=domain==='communication'?LEVELS[level-1].categories:domainCategories(level,domain);
  return [...base,...variedTasks(level,domain)].map(c=>{const result={...c,domain,...(c.id.startsWith("hearing-")?{description:"Diferencie padrões sonoros",tasks:auditoryTasks(level)}:{})};return result.tasks?{...result,tasks:result.tasks.map(t=>({...t,hint:t.hint||taskHint(t)}))}:result;});
}

const toneSets = [
  [['grave','Som grave'],['agudo','Som agudo']],
  [['grave','Um som grave'],['agudo','Um som agudo'],['dois','Dois sons'],['tres','Três sons']],
  [['subida','Grave, agudo'],['descida','Agudo, grave'],['alternado','Grave, agudo, grave'],['alternado2','Agudo, grave, agudo']]
];
export function auditoryTasks(level){
 const list=toneSets[level-1];
 return list.map(([tone,answer])=>({prompt:'Ouça e identifique o padrão sonoro.',choices:list.map(x=>x[1]),answer,tone,hint:level===1?'Sons graves são mais baixos e profundos; agudos são mais finos. Ouça novamente.':level===2?'Conte quantos sons separados você ouve. Se for só um, compare se é grave ou agudo.':'Ouça o primeiro som e depois perceba se a altura sobe ou desce. Conte quantos sons há.',soundText:answer}));
}

function taskHint(t){
  const p=t.prompt.toLowerCase();
  if(p.includes('símbolo aparece duas vezes'))return 'Conte quantas vezes cada figura aparece; duas delas aparecem somente uma vez.';
  if(p.includes('figura é diferente'))return 'Compare cada figura com a que aparece mais vezes.';
  if(p.includes('sequência'))return 'Compare a primeira figura e avance uma posição de cada vez.';
  if(p.includes('seta'))return 'Observe para onde aponta a ponta da seta.';
  if(p.includes('figura igual'))return 'Compare o contorno: veja se tem curvas, três ou quatro lados.';
  if(p.includes('objeto é igual'))return 'Pense no objeto mostrado: ele pode abrir uma fechadura.';
  if(p.includes('número'))return 'Leia o número pedido e compare os algarismos das opções.';
  if(p.includes('toque'))return 'Observe o símbolo solicitado antes de tocar na alternativa.';
  return 'Compare as alternativas uma de cada vez com a informação apresentada.';
}
