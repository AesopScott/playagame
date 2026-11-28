const slot = (target, options, after) => ({target,options,after});

export const plotDrafts = [
  {
    objective: 'Make something tiny open the way to something enormous.',
    lead: 'The tiny ',
    edits: [
      slot('key',['toenail','meatball','sneeze','booger'],' opened the '),
      slot('cupboard',['volcano','moonbase','waterpark','spaceship'],' beneath the floorboards. Inside, a '),
      slot('radio',['raccoon','toaster','bagpipe','goblin'],' was still humming.')
    ]
  },
  {
    objective: 'Turn a harmless object into a suspicious clue.',
    lead: 'In the ',
    edits: [
      slot('hallway',['sauna','aquarium','chimney','limousine'],', someone had left a single '),
      slot('receipt',['denture','mustache','dumpling','plunger'],' with a '),
      slot('warning',['horoscope','recipe','selfie','subpoena'],' taped to it.')
    ]
  },
  {
    objective: 'Introduce the least useful person to handle an emergency.',
    lead: 'The emergency ',
    edits: [
      slot('committee',['choir','daycare','orchestra','circus'],' sent a '),
      slot('guard',['pigeon','toddler','ventriloquist','mannequin'],' to take charge. Everyone '),
      slot('clapped',['yodeled','hiccupped','moonwalked','quacked'],'.')
    ]
  },
  {
    objective: 'Make a routine mistake a matter of national importance.',
    lead: 'By noon, news of the ',
    edits: [
      slot('mistake',['wedgie','burp','haircut','fart'],' had reached the '),
      slot('manager',['pope','pharaoh','empress','admiral'],', who ordered a formal '),
      slot('inquiry',['exorcism','coronation','dance-off','séance'],'.')
    ]
  },
  {
    objective: 'Reveal a surprisingly petty reason for the whole mess.',
    lead: 'A ',
    edits: [
      slot('note',['billboard','voicemail','tattoo','telegram'],' explained that it was '),
      slot('revenge',['karaoke','therapy','blackmail','sabotage'],' over a '),
      slot('bill',['pickle','coupon','handkerchief','pudding'],' nobody remembered.')
    ]
  },
  {
    objective: 'Make the narrator sound wildly overconfident.',
    lead: 'I handled the ',
    edits: [
      slot('situation',['haunting','stampede','tantrum','bake-off'],' with the confidence of a '),
      slot('professional',['kindergartener','psychic','lifeguard','dictator'],' and absolutely no '),
      slot('plan',['pants','eyebrows','dignity','alibi'],'.')
    ]
  },
  {
    objective: 'Sneak in a ridiculous family secret.',
    lead: 'Only then did ',
    edits: [
      slot('Grandma',['Bigfoot','Granny','Babs','Cleopatra'],' admit that she had once been a '),
      slot('clerk',['pirate','wrestler','hypnotist','stuntwoman'],' and still knew how to '),
      slot('disappear',['juggle','levitate','teleport','breakdance'],'.')
    ]
  },
  {
    objective: 'Give the characters an absurd tool they have to take seriously.',
    lead: 'The only ',
    edits: [
      slot('tool',['weapon','invention','contraption','instrument'],' anybody could find was a '),
      slot('flashlight',['spork','loofah','kazoo','whisk'],', which everyone agreed was probably '),
      slot('enough',['haunted','edible','sentient','illegal'],'.')
    ]
  },
  {
    objective: 'Make the next visitor absurdly conspicuous.',
    lead: 'The next ',
    edits: [
      slot('visitor',['undertaker','beekeeper','taxidermist','detective'],' wore a '),
      slot('raincoat',['sombrero','spacesuit','tutu','lampshade'],' and insisted on keeping a low '),
      slot('profile',['altitude','budget','neckline','IQ'],'.')
    ]
  },
  {
    objective: 'Make someone vastly overreact to a minor inconvenience.',
    lead: 'After a brief ',
    edits: [
      slot('discussion',['conga','giggle','staredown','sniff'],', the '),
      slot('chairperson',['janitor','mascot','fishmonger','referee'],' declared a '),
      slot('delay',['curfew','boycott','lockdown','duel'],' until further notice.')
    ]
  },
  {
    objective: 'Add a bizarre rule that everyone follows without question.',
    lead: 'Nobody was allowed to ',
    edits: [
      slot('speak',['twerk','blink','slurp','whistle'],' until someone '),
      slot('rang',['licked','tickled','headbutted','saluted'],' the '),
      slot('bell',['tuba','grapefruit','accordion','grandfather'],' three times.')
    ]
  },
  {
    objective: 'Make everyone realize they’ve been looking in the wrong place.',
    lead: 'The missing ',
    edits: [
      slot('object',['crown','casserole','wig','tooth'],' had been inside the '),
      slot('drawer',['piñata','stovepipe','mailbox','wombat'],' the entire '),
      slot('time',['honeymoon','apocalypse','funeral','cruise'],'.')
    ]
  }
];
