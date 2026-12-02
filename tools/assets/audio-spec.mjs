// 提示词表：要生成哪些声音。改提示词、加声音改这里；make-audio.mjs 不带任何内容。
//   kind   hit  一下子的（落子、出手、砸中）：起音要快，挑起音最快、不拖泥带水的
//          soft 一小段的（号角、齐射、收钱）：挑有内容、不削波的
//          bed  垫在底下的环境声：挑最平稳的（没有突然的一下），游戏里循环着放
//   variants 入库几个（游戏里轮着放）；seeds 试几个种子
// 名字就是游戏里那一下的名字（packages/game/src/audio.ts）：有这一条就放它，没有就现合成。
const DRY = 'close microphone, dry, no music, no voice, no reverb';

export const SPEC = {
  amb_build: { kind: 'bed', seconds: 24, variants: 1, seeds: 5, prompt: 'Calm seaside ambience, gentle steady sea breeze and soft small waves on a beach far away, constant and even, very quiet, no birds, no voices, no music, no sudden sounds. Length: 24 seconds' },
  amb_battle: { kind: 'bed', seconds: 24, variants: 1, seeds: 5, prompt: 'Distant battlefield ambience, a large crowd of soldiers roaring and shouting far away as one continuous even wash, low rumble, constant level, no single voice, no music, no explosions, no sudden sounds. Length: 24 seconds' },
  place: { kind: 'hit', seconds: 1.2, variants: 2, seeds: 5, prompt: `A heavy wooden game piece set down firmly on a wooden board, one solid satisfying thunk with a tiny rattle, ${DRY}. Length: 1 second` },
  chain: { kind: 'soft', seconds: 2.5, variants: 1, seeds: 5, prompt: 'A bright magical chime swell, three small bells ringing upward in harmony with a warm shimmer, rewarding, short, no melody, no voice, no drums. Length: 2.5 seconds' },
  ascend: { kind: 'soft', seconds: 3, variants: 1, seeds: 5, prompt: 'A short triumphant brass fanfare swell with a rising shimmer and one deep drum hit at the start, grand and bright, no voice, no long melody. Length: 3 seconds' },
  expand: { kind: 'soft', seconds: 2.5, variants: 1, seeds: 4, prompt: `Heavy stone slabs grinding and sliding into place, low rumble ending with one solid thud, ${DRY}. Length: 2.5 seconds` },
  coins: { kind: 'soft', seconds: 2, variants: 1, seeds: 5, prompt: `Many gold coins poured into a wooden chest, cascading bright metallic clinks, ${DRY}. Length: 2 seconds` },
  horn: { kind: 'soft', seconds: 3.5, variants: 1, seeds: 6, prompt: 'One long deep war horn blast, a single sustained low brass horn note calling an army to battle, outdoors, powerful, no music, no voice, no drums. Length: 3.5 seconds' },
  arrow: { kind: 'hit', seconds: 1, variants: 2, seeds: 5, prompt: `A bow string released and an arrow flying past, one sharp twang with a short whoosh, ${DRY}. Length: 1 second` },
  volley: { kind: 'hit', seconds: 1.5, variants: 2, seeds: 5, prompt: 'A large siege catapult releasing, a heavy wooden thump and creak followed by a whoosh, single shot, outdoors, no voice, no music. Length: 1.5 seconds' },
  heavy: { kind: 'hit', seconds: 1.2, variants: 2, seeds: 5, prompt: `A giant stone fist slamming into the ground, one massive deep impact thud with crumbling debris, ${DRY}. Length: 1 second` },
  miracle_egypt: { kind: 'soft', seconds: 3, variants: 1, seeds: 5, prompt: 'A giant orbital energy beam striking the ground, a rising electric whine then one enormous sustained roaring blast with crackling energy, science fiction, no voice, no music. Length: 3 seconds' },
  win: { kind: 'soft', seconds: 3, variants: 1, seeds: 5, prompt: 'A crowd of soldiers cheering in victory outdoors, one big joyful roar swelling and fading, no music, no single clear voice. Length: 3 seconds' },
  lose: { kind: 'soft', seconds: 3, variants: 1, seeds: 4, prompt: 'One slow deep funeral drum hit with a long low dark tail, somber, no voice, no melody. Length: 3 seconds' },
  fire: { kind: 'hit', seconds: 1.2, variants: 2, seeds: 5, prompt: 'One short burst of fire breath, a roaring whoosh of flame that starts instantly and fades fast, no voice, no music. Length: 1 second' },
  bolt: { kind: 'hit', seconds: 1.5, variants: 2, seeds: 5, prompt: 'One lightning bolt striking the ground very close, a sharp electric crack immediately followed by a short deep thunder boom, single strike, no rain, no voice, no music. Length: 1.5 seconds' },
  ritual: { kind: 'soft', seconds: 3, variants: 1, seeds: 5, prompt: 'One deep bronze ceremonial gong struck once, a single strike with a long shimmering resonant tail, ancient temple, no voice, no melody, no drums. Length: 3 seconds' },
  miracle_aztec: { kind: 'soft', seconds: 3, variants: 1, seeds: 5, prompt: 'Deep ritual war drums pounding fast and a fierce crowd of warriors roaring a war cry that swells, primal and menacing, outdoors, no melody, no single clear voice. Length: 3 seconds' },
  miracle_qin: { kind: 'soft', seconds: 3, variants: 1, seeds: 5, prompt: 'One big war drum hit, then hundreds of arrows released at once, a massive volley whooshing overhead and raining down, outdoors, no voice, no music. Length: 3 seconds' },
  miracle_greece: { kind: 'soft', seconds: 3, variants: 1, seeds: 5, prompt: 'Three huge thunderbolts striking in quick succession, three sharp electric cracks each with a rolling boom, very close, no rain, no voice, no music. Length: 3 seconds' },
};
