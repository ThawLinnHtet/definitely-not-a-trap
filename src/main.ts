import { Capacitor } from '@capacitor/core';
import Phaser from 'phaser';
import '@fontsource/pixelify-sans/latin-400.css';
import '@fontsource/pixelify-sans/latin-700.css';
import './style.css';
import { isCollectible, levels, levelsFor, type BladeRail, type Difficulty, type FloodBridge, type Kind, type Surface } from './levels';
import { TouchControls } from './touch-controls';
import { finishRun, formatTime, readRecords, readRun, recordClear, writeRun, type SavedRun } from './run-progress';
import { playTrapSound, type TrapSound } from './trap-audio';
import { heroTexture, registerHeroFrames } from './hero-art';

const nativeApp = Capacitor.isNativePlatform();

const W = 836;
const H = 470;
const CAMERA_ZOOM = .89;
const ROLLING_COIN_SPEED = 210;
const ROCK_WARNING_MS = 130;
const ROCK_TRIGGER_RANGE = 76;
const DOUBLE_ROCK_TRIGGER_RANGE = 140;
const DECOY_ROCK_OFFSET = 44;
const DECOY_ROCK_WARNING_MS = 83;
const SECOND_ROCK_WARNING_MS = 75;
const SPIKE_WARNING_MS = 250;
const SPIKE_TRIGGER_RANGE = 125;
const BAIT_WARNING_MS = 120;
const GATEKEEPER_STOMPS = 3;
const GATEKEEPER_RETREAT_SPEED = 250;
const GATEKEEPER_SHELTER_MS = 700;
const GATEKEEPER_EXIT_DISTANCE = 92;
const STARTING_LIVES = 2;
const LIVES_SCREEN_MS = 485;
const CHECKPOINT_STATUS_MS = 1250;
const KEYBOARD_JUMP_BUFFER_MS = 128;
const TOUCH_JUMP_BUFFER_MS = 180;
const GATE_DROP_MS = 690;
const GATE_SPEED = 300;
const RETURN_SHUTTER_DELAY_MS = 680;
const RETURN_SHUTTER_SPEED = 190;
const SHORTCUT_BELT_SPEED = 175;
function levelLabel(index: number) {
  return `Level ${index + 1}`;
}

const saveKey = 'definitely-not-a-trap-progress';
const hud = document.querySelector<HTMLElement>('#hud')!;
const label = document.querySelector<HTMLElement>('#level')!;
const checkpointStatus = document.querySelector<HTMLElement>('#checkpoint-status')!;
const coins = document.querySelector<HTMLElement>('#coins')!;
const livesScreen = document.querySelector<HTMLElement>('#lives-screen')!;
const livesCount = document.querySelector<HTMLElement>('#lives-count')!;
const livesAnnouncement = document.querySelector<HTMLElement>('#lives-announcement')!;
const caption = document.querySelector<HTMLElement>('#caption')!;
const overlay = document.querySelector<HTMLElement>('#overlay')!;
const menu = document.querySelector<HTMLElement>('#menu')!;
type Sprite = Phaser.Physics.Arcade.Image;
type Piece = { type: Kind; sprite: Sprite; x: number; y: number; range: number; warningMs: number; timer: number; direction: number; state: number; decoyLanded?: boolean; releasePlate?: { sprite: Phaser.GameObjects.Image; pressed: boolean } };
type RailPlatform = { sprite: Sprite; left: number; right: number; channel: string; direction: number };
type SlidingLedge = {
  floor: Sprite; art: Phaser.GameObjects.Graphics; center: number; triggerX: number; shift: number; startedAt?: number;
};
type FloodSegment = { floor: Sprite; art: Phaser.GameObjects.Graphics };
type FloodBridgeState = {
  deck: FloodSegment; shelves: FloodSegment[]; triggerX: number; startedAt?: number; revealed?: boolean;
};
type PressureSwitch = { sprite: Phaser.GameObjects.Image; rail: RailPlatform; offset: number | null; y: number; pressed: boolean };
let unlocked = 0;
let muted = false;
try {
  const stored = JSON.parse(localStorage.getItem(saveKey) ?? '{}');
  const savedLevel: unknown = stored.unlocked;
  if (typeof savedLevel === 'number' && Number.isInteger(savedLevel)) {
    unlocked = Phaser.Math.Clamp(savedLevel, 0, levels.length - 1);
  }
  muted = stored.muted === true;
} catch { /* Storage can be unavailable in private contexts. */ }

function unlockedFromRecords(difficulty: Difficulty) {
  return readRecords(difficulty).reduce((next, record, index, records) =>
    record ? Math.min(index+1,records.length-1) : next, 0);
}

unlocked = Math.max(unlocked, unlockedFromRecords('easy'));
let hardUnlocked = unlockedFromRecords('hard');

function saveProgress() {
  try { localStorage.setItem(saveKey, JSON.stringify({ unlocked, muted })); }
  catch { /* Progress remains available for this session. */ }
}

let audio: AudioContext | undefined;
function sound(cue: number | TrapSound, duration = .11, end?: number) {
  if (muted || !window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state !== 'running') void audio.resume().catch(() => {});
    if (typeof cue === 'string') {
      playTrapSound(audio,cue);
      return;
    }
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(cue, audio.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(end ?? cue, audio.currentTime + duration);
    gain.gain.setValueAtTime(.075, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, audio.currentTime + duration);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + duration);
  } catch { /* The game remains playable without sound. */ }
}

type Action = { title: string; run: () => void; disabled?: boolean; record?: string };
function showMenu(title: string, detail: string, actions: Action[]) {
  menu.replaceChildren();
  const heading = document.createElement('h1');
  heading.textContent = title;
  const description = document.createElement('p');
  description.textContent = detail;
  const group = document.createElement('div');
  group.className = 'actions';
  actions.forEach((action,index) => {
    const button = document.createElement('button');
    button.textContent = action.title;
    button.disabled = !!action.disabled;
    button.addEventListener('click', action.run);
    if (action.record) {
      const row=document.createElement('div');
      row.className='level-record';
      const best=document.createElement('small');
      best.id='level-record-'+index;
      best.textContent=action.record;
      button.setAttribute('aria-describedby',best.id);
      row.append(button,best);
      group.append(row);
    } else {
      group.append(button);
    }
  });
  menu.append(heading, description, group);
  overlay.hidden = false;
  group.querySelector<HTMLButtonElement>('button:enabled')?.focus();
}
function closeMenu() {
  if (overlay.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  overlay.hidden = true;
}

class Adventure extends Phaser.Scene {
  private index = 0;
  private difficulty: Difficulty = 'easy';
  private get map() { return levelsFor(this.difficulty)[this.index]; }
  private get hard() { return this.difficulty==='hard'; }
  private get easyOpening() { return this.index===0 && !this.hard; }
  private checkpoint?: number;
  private runId?: string;
  private runMilliseconds = 0;
  private runDeaths = 0;
  private readonly checkpointFlags = new Map<number, Phaser.GameObjects.Image>();
  private checkpointStatusUntil = 0;
  private touch!: TouchControls;
  private gatekeeperDefeated = false;
  private gatekeeperRetreat?: 'entering' | 'sheltered' | 'returning';
  private lives = STARTING_LIVES;
  private collected = new Set<number>();
  private paused = true;
  private dead = false;
  private onTitle = true;
  private started = false;
  private finishOpen = false;
  private shortcutRevealed = false;
  private escapeGate?: { x: number; startedAt?: number };
  private signalGateStartedAt?: number;
  private returnShutter?: { x: number; startedAt: number };
  private returnFlag?: Phaser.GameObjects.Image;
  private routePlatforms: Array<{
    floor: Phaser.Physics.Arcade.Image;
    art: Phaser.GameObjects.Graphics;
    route: 'outbound' | 'return';
  }> = [];
  private lastGround = -1000;
  private jumpBufferedUntil = 0;
  private stride = 0;
  private wasGrounded = false;
  private fallSpeed = 0;
  private landUntil = 0;
  private jumpHeld = false;
  private dust!: Phaser.GameObjects.Particles.ParticleEmitter;
  private coinSpark!: Phaser.GameObjects.Particles.ParticleEmitter;
  private scenery!: Phaser.GameObjects.Image;
  private openingScenery?: Phaser.GameObjects.Container;
  private captionUntil = 0;
  private clock = 0;
  private scaleCamera = 0;
  private player!: Sprite;
  private hero!: Phaser.GameObjects.Image;
  private terrain!: Phaser.Physics.Arcade.StaticGroup;
  private exitFlag!: Phaser.GameObjects.Image;
  private draw!: Phaser.GameObjects.Graphics;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private pieces: Piece[] = [];
  private lines = new Set<number>();
  private actors: Phaser.GameObjects.GameObject[] = [];
  private landingArt: Phaser.GameObjects.Components.Visible[] = [];
  private colliders: Phaser.Physics.Arcade.Collider[] = [];
  private railPlatforms: RailPlatform[] = [];
  private pressureSwitches: PressureSwitch[] = [];
  private slidingLedges: SlidingLedge[] = [];
  private bladeRails: Array<BladeRail & { startedAt?: number }> = [];
  private floodBridges: FloodBridgeState[] = [];

  constructor() { super('adventure'); }
  preload() {
    this.load.image('landscape', '/art/grassland.png');
    this.load.image('worlds', '/art/adventure-worlds.png');
    this.load.image('clockworks', '/art/clockworks.png');
    this.load.image('foundry', '/art/flooded-foundry.png');
    this.load.image('signal-yard', '/art/storm-signal-yard.webp');
    this.load.image('glasshouse', '/art/midnight-glasshouse.webp');
    this.load.image('observatory', '/art/broken-observatory.webp');
    this.load.image('archive', '/art/sunken-archive.webp');
    this.load.image(heroTexture, '/art/adventurer-motion.png');
  }
  create() {
    this.makeTextures();
    registerHeroFrames(this.textures);
    const worlds = this.textures.get('worlds');
    const {width, height} = worlds.getSourceImage();
    const halfWidth = Math.floor(width/2);
    const halfHeight = Math.floor(height/2);
    for (let i=0;i<4;i++) {
      worlds.add(`world-${i+1}`,0,(i%2)*halfWidth,Math.floor(i/2)*halfHeight,halfWidth,halfHeight);
    }
    this.draw = this.add.graphics().setDepth(6);
    this.keys = this.input.keyboard!.addKeys('LEFT,RIGHT,UP,A,D,W,SPACE,ESC,R') as typeof this.keys;
    this.touch=new TouchControls(()=>this.canPlay(),()=>this.pauseGame());
    document.querySelector('[data-pause]')!.addEventListener('click',()=>{
      if (!this.touch.portrait && this.canPlay()) this.pauseGame();
    });
    const togglePause = (event: KeyboardEvent) => {
      if (this.touch.portrait || event.repeat || this.onTitle || this.dead || this.finishOpen || !livesScreen.hidden) return;
      if (event.code === 'Escape' && document.fullscreenElement) return;
      event.preventDefault();
      if (this.paused) this.resumeGame(); else this.pauseGame();
    };
    this.input.keyboard!.on('keydown-ESC', togglePause);
    this.input.keyboard!.on('keydown-P', togglePause);
    this.input.keyboard!.on('keydown-R', () => {
      if (!this.touch.portrait && this.canPlay()) this.die();
    });
    this.game.events.on(Phaser.Core.Events.BLUR, () => {
      if (this.canPlay()) this.pauseGame();
    });
    const saveCurrentRun=()=>this.persistRun();
    window.addEventListener('pagehide',saveCurrentRun);
    const saveWhenHidden=()=>{
      if (!document.hidden) return;
      saveCurrentRun();
      if (nativeApp && this.canPlay()) this.pauseGame();
    };
    document.addEventListener('visibilitychange',saveWhenHidden);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN,()=>{
      window.removeEventListener('pagehide',saveCurrentRun);
      document.removeEventListener('visibilitychange',saveWhenHidden);
    });
    this.loadLevel(0);
    this.scale.on(Phaser.Scale.Events.RESIZE,this.positionCamera,this);
    const stage=document.querySelector<HTMLElement>('#stage')!;
    const resize=new ResizeObserver(([entry])=>{
      const {width,height}=entry.contentRect;
      if (width>0 && height>0 && (width!==this.scale.width || height!==this.scale.height)) {
        this.scale.setParentSize(width,height);
      }
    });
    resize.observe(stage);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN,()=>resize.disconnect());
    this.title();
  }
  private makeTextures() {
    const g = this.make.graphics({x:0,y:0}, false);
    const texture = (name: string, w: number, h: number, paint: () => void) => {
      g.clear(); paint(); g.generateTexture(name,w,h);
    };
    const fill = (color: number,x: number,y: number,w: number,h: number) => g.fillStyle(color).fillRect(x,y,w,h);
    texture('body',30,51,()=>fill(0xffffff,0,0,30,51));
    texture('dust',7,5,()=>{
      fill(0xb78c61,0,2,7,3); fill(0xe1bf8e,2,0,3,4);
    });
    texture('rail-platform',100,17,()=>{
      fill(0x312b32,0,2,100,15); fill(0x805942,4,4,92,10);
      fill(0xebba74,2,0,96,4); fill(0xa67c51,7,5,86,2);
      for (let x=8;x<94;x+=21) {
        fill(0x473844,x,8,12,6); fill(0xe2a666,x+3,8,5,4);
      }
    });
    texture('pressure-switch',24,7,()=>{
      fill(0x372d32,0,3,24,4); fill(0xbe562d,2,1,20,4);fill(0xffbd68,5,0,14,2);
    });
    texture('plank',50,19,()=>{
      fill(0x432820,0,2,50,17); fill(0x825334,2,5,46,11); fill(0xc58e50,1,1,47,5);
      fill(0xe7b579,3,0,45,2); fill(0x583729,7,9,30,2); fill(0xb4a187,6,8,3,4);
      fill(0xb4a187,42,8,3,4);
    });
    texture('coin-spark',5,5,()=>{
      fill(0xffcc64,2,0,1,5); fill(0xffe5a2,0,2,5,1);
    });
    texture('coin',15,19,()=>{
      fill(0x7d4b23,3,0,9,19); fill(0x7d4b23,0,4,15,11);
      fill(0xffc54e,4,2,7,15); fill(0xeaa039,2,5,11,9); fill(0xffe591,5,4,2,9);
    });
    const creature = (name: string, color: number, w: number, h: number) => texture(name,w,h,()=>{
      fill(0x33242b,0,8,w,h-8); fill(color,4,3,w-8,h-9); fill(color,10,0,w-20,7);
      fill(0xf9e6b5,w-19,10,9,7); fill(0x312530,w-13,11,4,6);
      fill(0x503428,4,h-6,8,6); fill(0x503428,w-12,h-6,8,6);
    });
    creature('enemy',0xaf5740,35,28);
    creature('hopper',0x67974d,31,25);
    creature('flyer',0x745c9c,43,24);
    creature('chase',0xb4413b,56,48);
    creature('boss',0x8a526a,75,63);
    texture('rock',37,38,()=>{
      const facet=(color: number,coords: [number,number][]) =>
        g.fillStyle(color).fillPoints(coords.map(([x,y])=>({x,y})),true);
      facet(0x382d32,[[0,15],[8,6],[16,2],[29,4],[36,13],[37,27],[27,36],[12,37],[3,29]]);
      facet(0x7a6561,[[3,16],[10,8],[17,5],[28,7],[32,14],[26,24],[13,27],[5,24]]);
      facet(0xa5917e,[[10,9],[18,5],[28,7],[29,12],[22,15],[12,16],[5,20],[6,15]]);
      facet(0x57444a,[[32,14],[35,26],[26,34],[13,34],[5,26],[13,27],[25,23]]);
      facet(0x615151,[[22,14],[28,12],[25,22],[14,25],[16,20]]);
      fill(0xc1aa8f,12,9,7,2); fill(0xc1aa8f,9,11,4,2); fill(0x9c8375,9,21,4,2);
      fill(0x775c5e,22,27,5,2); fill(0x907570,30,19,3,3);
    });
    texture('spike',41,26,()=>{
      g.fillStyle(0x493942);
      for (let i=0;i<3;i++) g.fillTriangle(i*13,25,i*13+7,0,i*13+15,25);
      g.fillStyle(0xd7ba93);
      for (let i=0;i<3;i++) g.fillTriangle(i*13+3,23,i*13+7,2,i*13+10,23);
    });
    texture('checkpoint-folded',36,62,()=>{
      fill(0x533723,4,0,5,62); fill(0xd9ad6c,5,1,2,60);
      fill(0x6f5342,8,5,7,17); fill(0xb98b60,9,5,3,14);
    });
    texture('exit',36,62,()=>{
      fill(0x533723,4,0,5,62); fill(0xd9ad6c,5,1,2,60); fill(0x57723b,8,4,26,20);
      fill(0x91a755,9,4,24,3); fill(0xffe3a4,16,9,11,3); fill(0xffe3a4,23,12,4,4);
    });
    g.destroy();
  }
  private track<T extends Phaser.GameObjects.GameObject>(object: T): T {
    this.actors.push(object);
    return object;
  }
  private loadLevel(index: number, bossHits = 0) {
    this.gatekeeperRetreat=undefined;
    this.touch.clear();
    this.index = index;
    const map = this.map;
    for (const collider of this.colliders) collider.destroy();
    this.colliders = [];
    this.railPlatforms=[];
    this.pressureSwitches=[];
    this.slidingLedges=[];
    this.bladeRails=map.bladeRails.map(rail=>({...rail}));
    this.floodBridges=[];
    this.terrain?.destroy(true);
    this.actors.forEach(object => object.destroy());
    this.actors = [];
    this.landingArt = [];
    this.pieces = [];
    this.lines.clear();
    this.dead = false;
    this.finishOpen = false;
    this.shortcutRevealed=false;
    this.returnShutter=undefined;
    this.returnFlag=undefined;
    this.routePlatforms=[];
    this.escapeGate = map.escapeGate && { x: map.escapeGate.x };
    this.signalGateStartedAt=undefined;
    this.lastGround = -1000;
    this.jumpBufferedUntil = 0;
    this.stride = 0;
    this.wasGrounded = false;
    this.fallSpeed = 0;
    this.landUntil = 0;
    this.jumpHeld = false;
    this.clock = 0;
    this.captionUntil = 0;
    this.checkpointFlags.clear();
    this.checkpointStatusUntil=0;
    checkpointStatus.textContent='';
    this.scaleCamera = 0;
    caption.textContent = '';
    label.textContent = levelLabel(index)+(this.hard ? " · Hard" : "");
    this.syncCoinCount();
    livesScreen.hidden=true;
    this.cameras.main.setScroll(0,0);
    this.draw.clear();
    const backdrop=map.backdrop ?? (index>=5 ? 'clockworks' : 'worlds');
    const scenery=this.add.image(0,0,backdrop,backdrop==='worlds' ? `world-${index || 1}` : undefined);
    this.scenery=this.track(scenery.setOrigin(0).setScrollFactor(0).setDepth(-6));
    if (map.returnRoute) this.scenery.setTint(0xbac7e7);
    this.openingScenery=this.easyOpening ? this.makeOpeningScenery() : undefined;
    this.terrain = this.physics.add.staticGroup();
    for (const [x,y,w] of map.surfaces) {
      const surfaceDepth=this.easyOpening ? (y<=240 ? 14 : 36) : (y<=255 ? 14 : y<300 ? 22 : 36);
      const floor = this.terrain.create(x+w/2,y+surfaceDepth/2,'body') as Phaser.Physics.Arcade.Image;
      floor.setDisplaySize(w,surfaceDepth).setVisible(false).refreshBody();
      if (!this.easyOpening || x>=W) this.paintTerrain(x,y,w);
      else if (y>=300) this.paintTerrain(x,y,w,-5.5);
      if (this.easyOpening && x<W && y<300) {
        const ledge = this.track(this.add.graphics().setDepth(1).setVisible(false));
        ledge.fillStyle(0x624735).fillRect(x,y,w,13);
        ledge.fillStyle(0xc18e56).fillRect(x+3,y+4,w-6,6);
        ledge.fillStyle(0x859037).fillRect(x,y,w,4);
        ledge.fillStyle(0xb7b54b).fillRect(x+2,y,w-4,2);
        this.landingArt.push(ledge);
      }
    }
    for (const [x,y,width] of map.brakeZones) {
      const stripes=this.track(this.add.graphics().setDepth(2));
      stripes.fillStyle(0x352727).fillRect(x,y-3,width,9);
      stripes.fillStyle(0xf2bd65);
      for (let left=x+3;left+9<x+width;left+=9) {
        stripes.fillPoints([{x:left,y:y+4},{x:left+4,y:y+4},{x:left+9,y:y-2},{x:left+5,y:y-2}],true);
      }
    }
    if (map.falseShortcut) {
      const [x,y,width]=map.falseShortcut;
      const belt=this.track(this.add.graphics().setDepth(2));
      belt.fillStyle(0x342b34).fillRect(x,y-4,width,13);
      belt.fillStyle(0xe8ba71);
      for (let left=x+6;left+10<x+width;left+=16) {
        belt.fillTriangle(left,y+2,left+9,y-2,left+9,y+6);
      }
      this.track(this.add.text(x-8,y-15,'Shortcut ↗',{
        fontFamily:'Pixelify Sans, monospace',fontSize:'15px',color:'#ffdda2',
        stroke:'#392832',strokeThickness:3,
      }).setOrigin(0,1).setDepth(3));
    }
    for (const {surface:[x,y,width],route} of map.returnRoute?.surfaces ?? []) {
      const floor=this.terrain.create(x+width/2,y+11,'body') as Phaser.Physics.Arcade.Image;
      floor.setDisplaySize(width,22).setVisible(false).refreshBody();
      floor.body!.enable=route==='outbound';
      const art=this.paintTerrain(x,y,width).setVisible(route==='outbound');
      if (route==='outbound') {
        art.fillStyle(0xb17c73,.75);
        for (let offset=14;offset<width-10;offset+=24) {
          art.fillTriangle(x+offset-7,y+12,x+offset,y+8,x+offset,y+16);
        }
      }
      this.routePlatforms.push({floor,art,route});
    }
    const spawnX = this.checkpoint ?? map.start;
    this.player = this.track(this.physics.add.image(spawnX,this.groundAt(spawnX)-28,'body'))
      .setVisible(false).setMaxVelocity(248,720);
    this.hero = this.track(this.add.image(0,0,heroTexture,'idle').setDepth(8).setScale(.235));
    this.dust = this.track(this.add.particles(0,0,'dust',{
      emitting:false, lifespan:{min:140,max:340}, speedX:{min:-78,max:78},
      speedY:{min:-92,max:-28}, gravityY:230, scale:{start:.9,end:.25}, alpha:{start:.85,end:0},
    }).setDepth(7));
    this.coinSpark = this.track(this.add.particles(0,0,'coin-spark',{
      emitting:false,lifespan:{min:120,max:310},speed:{min:45,max:126},gravityY:170,
      scale:{start:1.2,end:.35},alpha:{start:1,end:0},
    }).setDepth(10));
    this.syncHero();
    this.colliders.push(this.physics.add.collider(this.player,this.terrain));
    for (const bridge of map.floodBridges) this.addFloodBridge(bridge);
    for (const [x,y,width] of map.vanishingSurfaces) this.addVanishingBlock(x,y,width);
    for (const [x,y,width] of map.ceilingSpikes) this.addCeilingSpikes(x,y,width);
    for (const {surface:[x,y,width],triggerX,shift} of map.slidingLedges) this.addSlidingLedge(x,y,width,triggerX,shift);
    for (const {x,y,travel,channel} of map.platforms) this.addRailPlatform(x,y,travel,channel);
    for (const {x,y,channel,mounted} of map.switches) {
      const rail=this.railPlatforms.find(platform=>platform.channel===channel);
      if (!rail) continue;
      const sprite=this.track(this.add.image(x,y,'pressure-switch').setOrigin(.5,1).setDepth(5));
      this.pressureSwitches.push({sprite,rail,offset:mounted?x-rail.left:null,y,pressed:false});
    }
    map.objects.forEach(([type,x,y,range,warningMs],i) => {
      if (this.gatekeeperDefeated && (type==='boss' || type==='fakeExit')) return;
      if (type==='bridge' || type==='coinBridge') {
        if (range) this.addBridge(x,y,range,type==='coinBridge');
      } else if (!isCollectible(type) || !this.collected.has(i)) {
        const piece=this.spawn(type,x,y,range,i,warningMs);
        if (type==='boss') piece.state=bossHits;
      }
    });
    this.exitFlag=this.track(this.add.image(map.exit,this.groundAt(map.exit),'exit').setOrigin(.5,1).setDepth(4));
    this.exitFlag.setVisible(this.gatekeeperDefeated || !map.objects.some(([type])=>type==='boss'));
    if (map.returnRoute) {
      const x=map.returnRoute.exit;
      this.returnFlag=this.track(this.add.image(x,this.groundAt(x),'exit')
        .setOrigin(.5,1).setDepth(4).setTint(0xb4ffca).setVisible(false));
    }
    this.updateEscapeGate(0);
    this.updateSignalGate();
    if (this.easyOpening) {
      this.landingArt.push(...this.pieces.filter(piece=>piece.x>594 && piece.x<W && piece.type!=='bridge')
        .map(piece=>piece.sprite));
      this.landingArt.forEach(object=>object.setVisible(false));
    }
    for (const x of map.checkpoints) {
      if (this.easyOpening && x<W) continue;
      const active=x===this.checkpoint;
      const flag=this.track(this.add.image(x,this.groundAt(x),active?'exit':'checkpoint-folded')
        .setOrigin(4/36,1).setDepth(4).setScale(.66));
      this.checkpointFlags.set(x,flag);
    }
    this.scaleCamera=this.scrollTarget(spawnX);
    this.positionCamera();
    if (this.paused) this.physics.pause(); else this.physics.resume();
  }
  private groundAt(x: number) {
    return Math.max(...this.map.surfaces.filter(([left,,width])=>x>=left && x<left+width)
      .map(([,y])=>y));
  }
  private scrollTarget(x: number) {
    const lookAhead=this.easyOpening ? 424+281*(1-Phaser.Math.Clamp((x-705)/450,0,1)) : 424;
    return Phaser.Math.Clamp(x-lookAhead,0,Math.max(0,this.map.exit+82-W));
  }
  private positionCamera() {
    const camera=this.cameras.main;
    const {width,height}=this.scale.gameSize;
    if (!width || !height || !this.player) return;

    // Keep pixel proportions and reveal more scenery on larger aspect ratios.
    const zoom=Math.min(width/520,height/H)*CAMERA_ZOOM;
    const viewWidth=width/zoom;
    const viewHeight=height/zoom;
    const openingLookAhead=this.easyOpening
      ? Math.min(Math.max(0,viewWidth-W)/2,W*.14)*(1-Phaser.Math.Clamp(this.scaleCamera/W,0,1))
      : 0;
    const centerX=viewWidth>=W ? this.scaleCamera+W/2+openingLookAhead : Phaser.Math.Clamp(
      this.player.x+viewWidth*.08,this.scaleCamera+viewWidth/2,this.scaleCamera+W-viewWidth/2,
    );
    const skyRoom=Math.min(Math.max(0,viewHeight-H)/2,H*.14);
    camera.setZoom(zoom).setScroll(centerX-width/2,(H-height)/2-skyRoom);

    const panDistance=Math.max(W,this.map.exit+82-W);
    this.fitScenery(this.scenery,width,height,viewWidth,viewHeight,
      100*Phaser.Math.Clamp(this.scaleCamera/panDistance,0,1),100);
    const openingAlpha=1-Phaser.Math.Clamp(this.scaleCamera/360,0,1);
    this.openingScenery?.setAlpha(openingAlpha).setVisible(openingAlpha>0);
  }
  private makeOpeningScenery() {
    const backdrop=this.track(this.add.container(0,0).setDepth(-5));
    // Reflect edge pixels into the wider camera view while keeping terrain aligned.
    for (const row of [-1,0,1]) {
      for (const col of [-1,0,1]) {
        backdrop.add(this.add.image((col+.5)*W,(row+.5)*H,'landscape')
          .setDisplaySize(W,H).setFlip(col!==0,row!==0));
      }
    }
    return backdrop;
  }
  private fitScenery(image: Phaser.GameObjects.Image,width: number,height: number,
    viewWidth: number,viewHeight: number,pan: number,overscan: number) {
    const scale=Math.max((viewWidth+overscan)/image.width,viewHeight/image.height);
    image.setScale(scale).setPosition(
      (width-image.width*scale+overscan)/2-pan,(height-image.height*scale)/2,
    );
  }
  private addCeilingSpikes(x: number,y: number,width: number) {
    const beamHeight=9;
    const depth=22;
    const center=x+width/2;
    const spikes=this.track(this.physics.add.staticImage(center,y+depth/2,'body'))
      .setDisplaySize(width,depth).setVisible(false).refreshBody();
    const art=this.track(this.add.graphics().setDepth(3));
    art.fillStyle(0x342c29).fillRect(x,y,width,beamHeight);
    art.fillStyle(0xe7a66d).fillRect(x,y+2,width,3);
    const teeth=Math.ceil(width/11);
    const step=width/teeth;
    art.fillStyle(0xecb47d);
    for(let tooth=0;tooth<teeth;tooth++) {
      const left=x+tooth*step;
      art.fillTriangle(left,y+beamHeight,left+step,y+beamHeight,left+step/2,y+depth);
    }
    this.colliders.push(this.physics.add.overlap(this.player,spikes,()=>this.die(center)));
  }
  private addVanishingBlock(x: number,y: number,width: number) {
    const depth=19;
    const center=x+width/2;
    const trigger=this.track(this.physics.add.staticImage(center,y+depth/2,'body'))
      .setDisplaySize(width,depth).setVisible(false).refreshBody();
    const art=this.paintTerrain(x,y,width,1,depth);
    art.lineStyle(1,0x132528,.73).beginPath()
      .moveTo(center-3,y+5).lineTo(center+1,y+9).lineTo(center-2,y+12).lineTo(center+2,y+16).strokePath();
    // Reject the collision before Arcade Physics can mark the decoy as jump footing.
    this.colliders.push(this.physics.add.overlap(this.player,trigger,undefined,()=>{
      const body=this.player.body as Phaser.Physics.Arcade.Body;
      if (!this.dead && body.velocity.y>0 && body.prev.y+body.height<=y+2) {
        trigger.disableBody(true,true);
        art.setVisible(false);
        this.dust.emitParticleAt(center,y,11);
        this.say('That block was painted on.');
        sound('bridge-snap');
      }
      return false;
    }));
  }
  private addSlidingLedge(x: number,y: number,width: number,triggerX: number,shift: number) {
    const depth=19;
    const center=x+width/2;
    const floor=this.track(this.physics.add.staticImage(center,y+depth/2,'body'))
      .setDisplaySize(width,depth).setVisible(false).refreshBody();
    const art=this.paintTerrain(x,y,width,2,depth);
    art.fillStyle(0x453244).fillRect(x+4,y+6,width-8,9);
    art.fillStyle(0xe1ab77);
    for (const bolt of [x+9,x+width-12]) art.fillRect(bolt,y+8,3,3);
    this.slidingLedges.push({floor,art,center,triggerX,shift});
    this.colliders.push(this.physics.add.collider(this.player,floor,undefined,()=>{
      const rider=this.player.body as Phaser.Physics.Arcade.Body;
      return rider.velocity.y>=0 && rider.prev.y+rider.height<=y+3;
    }));
  }
  private updateSlidingLedges() {
    const player=this.player.body as Phaser.Physics.Arcade.Body;
    for (const ledge of this.slidingLedges) {
      const {floor,art,center,triggerX,shift}=ledge;
      if (ledge.startedAt===undefined) {
        if (player.center.x<triggerX || player.center.x>center || player.bottom>floor.body!.top+26) continue;
        ledge.startedAt=this.clock;
        this.dust.emitParticleAt(center,floor.body!.top,8);
        sound('bridge-snap');
      }
      const progress=Math.min(1,(this.clock-ledge.startedAt)/160);
      const offset=Math.round(shift*Phaser.Math.Easing.Quadratic.Out(progress));
      if (floor.x!==center+offset) {
        floor.setX(center+offset).refreshBody();
        art.setX(offset);
      }
    }
  }
  private addRailPlatform(x: number,y: number,travel: number,channel: string) {
    const sprite=this.track(this.physics.add.image(x,y+8.5,'rail-platform')).setImmovable(true).setDepth(3);
    const deck=sprite.body as Phaser.Physics.Arcade.Body;
    deck.setAllowGravity(false).setFrictionX(1);
    const track=this.track(this.add.graphics().setDepth(2));
    track.fillStyle(0x392f3a).fillRect(x,y+28,travel,5);
    track.fillStyle(0x96755b).fillRect(x,y+27,travel,2);
    for (const stop of [x,x+travel]) track.fillStyle(0xbe945f).fillRect(stop-3,y+23,6,12);

    this.railPlatforms.push({sprite,left:x,right:x+travel,channel,direction:1});
    this.colliders.push(this.physics.add.collider(this.player,sprite,undefined,()=>{
      const rider=this.player.body as Phaser.Physics.Arcade.Body;
      return rider.velocity.y>=0 && rider.prev.y+rider.height<=deck.top+4;
    }));
  }
  private isPlatePressed(x: number, y: number) {
    const player=this.player.body as Phaser.Physics.Arcade.Body;
    return Math.abs(player.center.x-x)<14 && Math.abs(player.bottom-y)<4
      && (player.blocked.down||player.touching.down);
  }
  private updateRails() {
    for (const plate of this.pressureSwitches) {
      const {sprite,rail,offset,y}=plate;
      if (offset!==null) sprite.setX(rail.sprite.x+offset);
      const pressed=this.isPlatePressed(sprite.x,y);
      if (pressed===plate.pressed) continue;
      if (pressed) {
        rail.direction*=-1;
        sprite.setTint(0xffddb0);
        sound(380,.13,160);
      } else sprite.clearTint();
      sprite.setY(y+(pressed?2:0));
      plate.pressed=pressed;
    }
    for (const rail of this.railPlatforms) {
      const {sprite,left,right}=rail;
      const body=sprite.body as Phaser.Physics.Arcade.Body;
      const x=body.center.x;
      if (x<=left && rail.direction<0) {
        body.reset(left,sprite.y);
        rail.direction=1;
      } else if (x>=right && rail.direction>0) {
        body.reset(right,sprite.y);
        rail.direction=-1;
      }
      sprite.setVelocityX(112*rail.direction);
    }
  }
  private addBridge(start: number,y: number,width: number,coinTriggered: boolean) {
    const supports=this.track(this.add.graphics().setDepth(2));
    for (const [x,direction] of [[start+23,1],[start+width-9,-1]]) {
      supports.fillStyle(0x4a2a24).fillRect(x-8,y+1,16,125);
      supports.fillStyle(0x865131).fillRect(x-5,y+4,9,114);
      supports.lineStyle(12,0x593528).beginPath().moveTo(x,y+62).lineTo(x+direction*45,y+9).strokePath();
      supports.fillStyle(0x9c6440).fillRect(x-9,y-16,18,10);
      supports.fillStyle(0x553526).fillRect(x-11,y-7,22,6);
      supports.fillStyle(0xc19458).fillRect(x-10,y-3,20,3).fillRect(x-10,y+35,20,4);
    }
    const planks: Piece[] = [];
    for (let x=start;x<start+width;x+=49) {
      const plank=this.spawn('bridge',x+24,y);
      planks.push(plank);
      this.colliders.push(this.physics.add.collider(this.player,plank.sprite,()=>{
        if (!coinTriggered && plank.state===0) {
          plank.state=1;
          plank.timer=this.clock+(this.hard ? 390 : 590);
          sound(112,.09,80);
        }
      },()=>plank.state<2));
    }
    if (!coinTriggered) return;
    const coin=this.track(this.physics.add.staticImage(start+width-150,y-27,'coin')).setDepth(4);
    this.colliders.push(this.physics.add.overlap(this.player,coin,()=>{
      if (this.dead) return;
      coin.disableBody(true,true);
      this.coinSpark.emitParticleAt(coin.x,coin.y,10);
      this.dust.emitParticleAt(coin.x,y,7);
      for (const plank of planks) {
        plank.state=1;
        plank.timer=this.clock;
      }
      this.say('That coin dropped the bridge.');
      sound('bridge-snap');
    }));
  }
  private paintTerrain(x: number,y: number,w: number,depthOrder=1,blockDepth?: number) {
    const palettes = [
      [0x472b24,0x805239,0xb17a4d,0xd29b61,0x6d7a30,0xa8ac48],
      [0x302c26,0x554434,0x826043,0xb68a58,0x55723b,0x91a252],
      [0x272837,0x414050,0x626075,0x8a8599,0x57586f,0x908da9],
      [0x49302d,0x744d3c,0xa16a48,0xd59a65,0x8a573c,0xd49965],
      [0x35292d,0x56404a,0x76545a,0xae7c75,0x684b53,0xaa7971],
      [0x272b39,0x414756,0x60656d,0x939287,0x7d6457,0xc39563],
      [0x262639,0x42405b,0x65617b,0x9591ab,0x775153,0xd7a275],
    ];
    const foundry=this.map.backdrop==='foundry';
    const [shadow,stone,mid,light,rim,edge]=foundry
      ? [0x132528,0x33484b,0x476668,0x81a2a0,0x77513e,0xd6a66d]
      : this.map.backdrop==='signal-yard'
        ? [0x22263a,0x41485e,0x666f89,0x9ba9c6,0x55435d,0xc99b66]
        : this.map.backdrop==='glasshouse'
          ? [0x282137,0x443a56,0x665977,0x9d8dad,0x335c55,0x79aa8d]
          : this.map.backdrop==='observatory'
            ? [0x292132,0x4e3c52,0x71546a,0xac7d86,0x62475c,0xc69c77]
            : this.map.backdrop==='archive'
              ? [0x252d32,0x3a5251,0x5c7065,0x93998a,0x786341,0xc5a56c]
              : palettes[this.index];
    const graphics=this.track(this.add.graphics().setDepth(depthOrder));
    const tall=y>=300;
    const depth=blockDepth ?? (tall ? H-y+4 : y<=(this.easyOpening ? 240 : 255) ? 14 : 22);
    const pattern=new Phaser.Math.RandomDataGenerator([`${this.index}:${x}:${y}`]);

    graphics.fillStyle(shadow).fillRect(x,y,w,depth);
    graphics.fillStyle(stone).fillRect(x+3,y+3,w-6,depth-5);
    for (let row=11;row<depth-4;row+=19) {
      let offset=row%2===0 ? 8 : 3;
      while (offset<w-8) {
        const length=Math.min(pattern.between(12,38),w-offset-3);
        const height=Math.min(pattern.between(7,17),depth-row-1);
        const top=y+row+pattern.between(-2,2);
        graphics.fillStyle(mid,.72).fillRect(x+offset,top+2,length,height-3);
        graphics.fillStyle(light,.35).fillRect(x+offset+2,top,length-5,3);
        graphics.fillStyle(shadow,.63).fillRect(x+offset+5,top+height-1,length-5,2);
        offset+=length+pattern.between(2,7);
      }
    }
    graphics.fillStyle(rim).fillRect(x,y,w,7);
    graphics.fillStyle(edge).fillRect(x+2,y,w-4,3);
    for (let offset=5;offset<w-9;offset+=pattern.between(6,15)) {
      graphics.fillStyle(rim).fillRect(x+offset,y+6,pattern.between(3,7),pattern.between(2,6));
      graphics.fillStyle(light,.72).fillRect(x+offset-2,y+2,3,2);
    }
    return graphics;
  }
  private spawn(type: Exclude<Kind,'coinBridge'>,x: number,y: number,range=0,id=-1,warningMs=SPIKE_WARNING_MS) {
    const texture = type==='bridge' ? 'plank' : (type==='bait' || type==='rollingCoin') ? 'coin' : (type==='falling' || type==='doubleRock') ? 'rock' : (type==='spikes' || type==='jumpSpikes' || type==='releaseSpikes') ? 'spike' : type==='fakeExit' ? 'exit' : type;
    const sprite = this.track(this.physics.add.image(x,y,texture)).setDepth(4);
    const body = sprite.body as Phaser.Physics.Arcade.Body;
    body.setAllowGravity(false);
    sprite.setImmovable();
    const piece: Piece = {type,sprite,x,y,range,warningMs,timer:0,direction:1,state:0};
    this.pieces.push(piece);
    if (type==='bridge') {
      sprite.setY(y+sprite.height/2).setDepth(3);
      body.updateFromGameObject();
      return piece;
    }
    if (type==='releaseSpikes') {
      const plate=this.track(this.add.image(x-range,y,'pressure-switch').setOrigin(.5,1).setDepth(5));
      piece.releasePlate={sprite:plate,pressed:false};
    }
    if (type==='spikes' || type==='jumpSpikes' || type==='releaseSpikes') sprite.setY(y-12).setVisible(false);
    else if (type==='falling' || type==='doubleRock' || type==='chase' || type==='boss') sprite.setVisible(false);
    else if (!isCollectible(type) && type!=='bait' && type!=='flyer') sprite.setY(y-sprite.height/2);
    body.updateFromGameObject();
    if (type==='fakeExit') return piece;
    this.colliders.push(this.physics.add.overlap(this.player,sprite,()=>{
      if (this.dead) return;
      if (type==='spikes' || type==='jumpSpikes' || type==='releaseSpikes') {
        if (type!=='spikes' && piece.state<2) return;
        this.raiseSpikes(piece);
        this.die(sprite.x);
        return;
      }
      if (!sprite.visible) return;
      if (isCollectible(type) || type==='bait') {
        if (isCollectible(type)) {
          if (type==='rollingCoin' && piece.state<2) return;
          this.collected.add(id);
          this.persistRun();
          sprite.disableBody(true,true);
          this.syncCoinCount();
          this.coinSpark.emitParticleAt(sprite.x,sprite.y,7);
          const popup=this.add.text(sprite.x,sprite.y-13,'+1',{
            fontFamily:'Pixelify Sans, monospace',fontSize:'18px',color:'#ffdf83',stroke:'#382521',strokeThickness:3,
          }).setOrigin(.5,1).setDepth(11);
          this.actors.push(popup);
          this.tweens.add({targets:popup,y:popup.y-29,alpha:0,duration:480,ease:'Quad.Out',onComplete:()=>{
            Phaser.Utils.Array.Remove(this.actors,popup);
            popup.destroy();
          }});
          sound(690,.12,990);
        } else if (piece.state===0) {
          piece.state=1;
          piece.timer=this.clock+(this.hard ? 72 : BAIT_WARNING_MS);
          sprite.setTexture('spike').setY(y+15).setTint(0xffbe77);
          body.setSize(this.hard ? 48 : 37,22,true).updateFromGameObject();
          this.coinSpark.emitParticleAt(sprite.x,y,5);
          sound(165,.18,105);
        } else if (piece.state===2) this.die(sprite.x);
        return;
      }
      if (type==='falling' || type==='doubleRock') {
        if (piece.state!==2 || (type==='doubleRock' && !piece.decoyLanded)) return;
        piece.state=3;
        sprite.disableBody(true,true);
        this.dust.emitParticleAt(sprite.x,sprite.y+9,9);
        this.die(sprite.x);
        return;
      }
      if (type==='boss' && (this.gatekeeperRetreat || this.clock<piece.timer)) return;
      const canStomp = type==='enemy'||type==='hopper'||type==='boss';
      const playerBody = this.player.body as Phaser.Physics.Arcade.Body;
      if (canStomp && playerBody.velocity.y>110 && playerBody.bottom < body.center.y+10) {
        this.player.setVelocityY(-385);
        sound(220,.15,110);
        if (type!=='boss' || ++piece.state>=GATEKEEPER_STOMPS) {
          sprite.disableBody(true,true);
          if (type==='boss') {
            this.gatekeeperDefeated=true;
            this.exitFlag.setVisible(true);
            this.say('Gatekeeper defeated. The real exit is ahead.');
          }
        } else if (piece.state===GATEKEEPER_STOMPS-1 && this.map.bossShelter!==undefined) {
          this.gatekeeperRetreat='entering';
          sprite.setAlpha(.68);
          this.say('The gatekeeper is taking cover. Wait for it to come out.');
        } else {
          piece.direction = this.player.x<sprite.x ? 1 : -1;
          piece.timer=this.clock+560;
          sprite.setAlpha(.46);
        }
        if (type==='boss') this.persistRun();
      } else this.die(sprite.x);
    }));
    return piece;
  }
  private syncCoinCount() {
    coins.hidden=this.collected.size===0;
    coins.textContent=`Coins ${this.collected.size}`;
  }
  private saveCheckpoint(x: number) {
    if (this.checkpoint!==undefined) this.checkpointFlags.get(this.checkpoint)?.setTexture('checkpoint-folded');
    this.checkpoint=x;
    this.persistRun();
    const flag=this.checkpointFlags.get(x);
    if (flag) {
      flag.setTexture('exit');
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        flag.setScale(.25,.66);
        this.tweens.add({targets:flag,scaleX:.66,duration:150,ease:'Quad.Out'});
      }
    }
    checkpointStatus.textContent='Checkpoint saved';
    this.checkpointStatusUntil=this.clock+CHECKPOINT_STATUS_MS;
    sound(525,.16,760);
  }
  private say(line: string) {
    caption.textContent = line;
    this.captionUntil = this.clock + 3450;
  }
  private syncHero(seconds = 0, grounded = false) {
    const body = this.player.body as Phaser.Physics.Arcade.Body;
    const speed = Math.abs(body.velocity.x);
    let pose = 'idle';
    if (!grounded) {
      pose = body.velocity.y < 55 ? 'rise' : 'fall';
    } else if (this.clock < this.landUntil) {
      pose = 'land';
    } else if (speed > 23) {
      this.stride += speed * seconds / 14;
      pose = `run-${Math.floor(this.stride) % 4}`;
    } else {
      this.stride = 0;
    }

    if (this.hero.frame.name !== pose) this.hero.setFrame(pose);
    const footY = body.bottom;
    const bob = grounded && speed > 24 ? Math.sin(this.stride * Math.PI) : 0;
    this.hero.setPosition(Math.round(this.player.x),Math.round(footY+bob));
    this.hero.setAngle(Phaser.Math.Linear(this.hero.angle,grounded ? 0 :
      Phaser.Math.Clamp(body.velocity.x / 45, -6, 6), Math.min(1,seconds*10)));
  }
  private die(sourceX?: number) {
    if (this.dead || this.paused) return;
    this.dead=true;
    this.touch.clear();
    this.lives--;
    this.runDeaths++;
    this.persistRun();
    this.physics.pause();

    const {hero}=this;
    const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const away=(sourceX===undefined ? 0 : Math.sign(this.player.x-sourceX)) || (hero.flipX ? 1 : -1);
    const x=hero.x;
    const y=Math.min(hero.y,H-18);
    hero.setFrame('fall').setPosition(x,y).setTint(0xffbea0);
    this.dust.emitParticleAt(x,y,8);
    sound('death');

    const quickCheckpoint=this.map.quickCheckpoint;
    if (quickCheckpoint && this.checkpoint===quickCheckpoint.x &&
        this.player.x>=quickCheckpoint.x && this.player.x<=quickCheckpoint.end) {
      this.tweens.add({targets:hero,alpha:0,duration:145,onComplete:()=>{
        this.loadLevel(this.index);
        this.say('A short jump clears the gap. Watch the teeth above.');
        if (this.touch.portrait && this.canPlay()) this.pauseGame();
      }});
      return;
    }

    if (reducedMotion) {
      this.tweens.add({targets:hero,alpha:0,duration:280,onComplete:()=>this.retryAfterDeath()});
      return;
    }

    this.cameras.main.shake(120,.004);
    this.tweens.chain({targets:hero,tweens:[
      {x:x+away*16,y:y-33,angle:away*22,scaleX:.25,scaleY:.22,duration:105,ease:'Quad.Out'},
      {x:x+away*37,y:y+76,angle:away*105,alpha:.14,scaleX:.21,scaleY:.21,duration:285,ease:'Quad.In'},
    ],onComplete:()=>this.retryAfterDeath()});
  }
  private retryAfterDeath() {
    this.showLives(()=>this.loadLevel(this.index));
  }
  private showLives(resume: () => void) {
    this.physics.pause();
    livesCount.textContent=`× ${this.lives}`;
    livesAnnouncement.textContent=`${this.lives} ${Math.abs(this.lives)===1 ? 'life' : 'lives'}`;
    livesScreen.hidden=false;
    this.time.delayedCall(LIVES_SCREEN_MS,()=>{
      livesScreen.hidden=true;
      resume();
      if (this.touch.portrait && this.canPlay()) this.pauseGame();
    });
  }
  private persistRun(replace=false) {
    if (!this.runId || !this.started || this.finishOpen) return;
    const bossHits=this.gatekeeperDefeated ? GATEKEEPER_STOMPS :
      this.dead ? 0 : this.pieces.find(piece=>piece.type==='boss')?.state ?? 0;
    writeRun({
      id:this.runId,index:this.index,checkpoint:this.checkpoint,lives:this.lives,
      coins:[...this.collected],bossHits,timeMs:Math.round(this.runMilliseconds),deaths:this.runDeaths,
    },replace,this.difficulty);
  }
  private start(index: number, freshRun = true, restored?: SavedRun) {
    this.onTitle = false;
    this.started = true;
    this.runId=restored?.id ?? (Date.now().toString(36)+Math.random().toString(36).slice(2));
    this.runMilliseconds=restored?.timeMs ?? 0;
    this.runDeaths=restored?.deaths ?? 0;
    this.checkpoint=restored?.checkpoint;
    this.gatekeeperDefeated=restored?.bossHits===GATEKEEPER_STOMPS;
    this.lives=restored?.lives ?? (freshRun?STARTING_LIVES:this.lives);
    this.collected=new Set(restored?.coins);
    this.paused = false;
    closeMenu();
    hud.hidden = false;
    this.loadLevel(index,restored?.bossHits);
    this.persistRun(true);
    this.showLives(()=>this.physics.resume());
    sound(385,.13,540);
  }
  private title() {
    this.onTitle = true;
    this.paused = true;
    hud.hidden = true;
    this.physics.pause();
    showMenu('Definitely Not a Trap!', 'The easiest game you’ll never finish.', [
      {title:'Easy Mode',run:()=>this.chooseMode('easy')},
      {title:'Hard Mode',run:()=>this.chooseMode('hard')},
      {title:muted?'Sound Off':'Sound On',run:()=>{ muted=!muted; saveProgress(); this.title(); }},
    ]);
  }
  private chooseMode(difficulty: Difficulty) {
    this.difficulty=difficulty;
    const saved=readRun(difficulty);
    const startIndex=this.hard ? hardUnlocked : unlocked;
    showMenu(this.hard?'Hard Mode':'Easy Mode',this.hard?'More traps. Fewer checkpoints.':'',[
      {title:saved ? (saved.checkpoint===undefined?'Resume '+levelLabel(saved.index):'Continue from Checkpoint') :
        (startIndex>0?'Continue Adventure':'Start Adventure'),run:()=>saved ? this.start(saved.index,false,saved) : this.start(startIndex)},
      {title:'Level Select',run:()=>this.select()},
      {title:'Back',run:()=>this.title()},
    ]);
  }
  private select() {
    const instructions=this.touch.enabled ? 'Use the side arrows to move and the up arrow to jump.' : 'Arrow keys or A / D to move. Space, W or ↑ to jump.';
    const records=readRecords(this.difficulty);
    const lastUnlocked=this.hard ? hardUnlocked : unlocked;
    showMenu(this.hard?'Hard Level Select':'Level Select',instructions, [
      ...levelsFor(this.difficulty).map((_,index)=>{
        const best=records[index];
        return {title:levelLabel(index),run:()=>this.start(index),disabled:index>lastUnlocked,
          record:best ? 'Best '+formatTime(best.timeMs)+' · Fewest deaths '+best.deaths : undefined};
      }),
      {title:'Back',run:()=>this.chooseMode(this.difficulty)},
    ]);
  }
  private canPlay() {
    return !this.paused && !this.dead && !this.finishOpen && livesScreen.hidden;
  }
  private pauseGame() {
    this.touch.clear();
    this.paused=true;
    this.physics.pause();
    this.persistRun();
    showMenu('Paused', `Coins ${this.collected.size}${this.touch.enabled?'':' · P to resume'}`,[
      {title:'Resume',run:()=>this.resumeGame()},
      {title:'Restart Level',run:()=>this.start(this.index)},
      {title:muted?'Sound Off':'Sound On',run:()=>{ muted=!muted; saveProgress(); this.pauseGame(); }},
      {title:'Main Menu',run:()=>{ this.started=false; this.title(); }},
    ]);
  }
  private resumeGame() {
    if (this.touch.portrait) return;
    this.paused=false;
    this.onTitle=false;
    hud.hidden=false;
    closeMenu();
    this.physics.resume();
  }
  private win() {
    this.touch.clear();
    this.finishOpen=true;
    this.paused=true;
    this.started=false;
    this.physics.pause();
    const timeMs=Math.round(this.runMilliseconds);
    const best=recordClear(this.index,timeMs,this.runDeaths,this.difficulty);
    finishRun(this.runId,this.difficulty);
    const complete = this.index===levels.length-1;
    const hasNext = this.index+1<levelsFor(this.difficulty).length;
    const lastLevel = levelsFor(this.difficulty).length-1;
    if (this.hard) hardUnlocked = Math.max(hardUnlocked,Math.min(this.index+1,lastLevel));
    else unlocked = Math.max(unlocked,Math.min(this.index+1,lastLevel));
    saveProgress();
    if (this.index===4 && hasNext) {
      this.start(this.index+1,false);
      return;
    }
    sound(550,.24,880);
    showMenu(complete?'Adventure Complete':`${levelLabel(this.index)} Clear`,`Coins ${this.collected.size} · Time ${formatTime(timeMs)} · Deaths ${this.runDeaths}\nBest ${formatTime(best.timeMs)} · Fewest deaths ${best.deaths}`,[
      {title:hasNext?'Next Level':'Level Select',run:()=>hasNext?this.start(this.index+1,false):this.select()},
      {title:'Play Again',run:()=>this.start(this.index,false)},
      {title:'Main Menu',run:()=>this.title()},
    ]);
  }
  private raiseSpikes(piece: Piece) {
    if (piece.state===2) return;
    piece.state=2;
    piece.sprite.setVisible(true);
    sound('spikes-rise');
  }
  private drawTrapWarning(x: number,y: number) {
    this.draw.fillStyle(0xde6f43,.68).fillRect(x-21,y,42,3);
    this.draw.fillStyle(0xffd28e,.9).fillRect(x-3,y-11,6,8);
  }
  private updateEscapeGate(seconds: number) {
    const marker=this.map.escapeGate;
    const gate=this.escapeGate;
    if (!marker || !gate) return;
    const body=this.player.body as Phaser.Physics.Arcade.Body;

    if (gate.startedAt===undefined && body.center.x>=marker.triggerX) {
      gate.startedAt=this.clock;
      this.say('The shutter is coming. Run and jump!');
      sound(210,.34,72);
    }

    const drop=gate.startedAt===undefined ? 0 : Math.min(1,(this.clock-gate.startedAt)/GATE_DROP_MS);
    if (drop===1) gate.x+=GATE_SPEED*seconds;

    const x=Math.round(gate.x);
    const teethY=marker.y-115+Math.round(drop*115);
    const top=marker.y-154;
    const plate=gate.startedAt===undefined ? 0xf2be61 : 0xef6551;
    this.draw.fillStyle(0x362522).fillRect(marker.triggerX-14,marker.y-4,28,4);
    this.draw.fillStyle(plate).fillRect(marker.triggerX-11,marker.y-5,22,3);
    this.draw.fillStyle(0x34251f).fillRect(x-16,top-8,32,12);
    for (let bar=x-12;bar<=x+12;bar+=8) {
      this.draw.fillStyle(0x9a5b3e).fillRect(bar-2,top,5,teethY-top-6);
      this.draw.fillStyle(0xffc278).fillRect(bar-1,top,1,teethY-top-6);
      this.draw.fillStyle(0xb9794c).fillTriangle(bar-3,teethY-7,bar+3,teethY-7,bar,teethY);
    }
    this.draw.fillStyle(0x6a4232).fillRect(x-15,teethY-17,30,7);
    this.draw.fillStyle(plate).fillRect(x-3,teethY-15,6,3);

    if (drop===1 && body.left<=gate.x+15) this.die(gate.x);
  }
  private addFloodBridge({deck,triggerX,shelves}: FloodBridge) {
    const makeSegment=([x,y,width]: Surface,enabled: boolean) => {
      const depth=18;
      const floor=this.terrain.create(x+width/2,y+depth/2,'body') as Sprite;
      floor.setDisplaySize(width,depth).setVisible(false).refreshBody();
      floor.body!.enable=enabled;
      const art=this.paintTerrain(x,y,width,2,depth).setVisible(enabled);
      return {floor,art};
    };
    this.floodBridges.push({
      deck:makeSegment(deck,true), shelves:shelves.map(shelf=>makeSegment(shelf,false)), triggerX,
    });
  }
  private updateFloodBridges() {
    const player=this.player.body as Phaser.Physics.Arcade.Body;
    for (const bridge of this.floodBridges) {
      if (bridge.revealed) continue;
      const {deck,shelves,triggerX}=bridge;
      const floor=deck.floor.body!;
      if (bridge.startedAt===undefined) {
        if (player.center.x<triggerX || player.center.x>floor.right) continue;
        bridge.startedAt=this.clock;
        sound('rock-warning');
      }

      const elapsed=this.clock-bridge.startedAt;
      const drop=Phaser.Math.Clamp((elapsed-105)/180,0,1);
      if (drop===0) {
        this.draw.fillStyle(0xeaa07d,.9).fillRect(floor.left,floor.top+3,floor.width,3);
        continue;
      }
      if (floor.enable) {
        floor.enable=false;
        this.dust.emitParticleAt(floor.left+26,floor.top,9);
        sound('bridge-snap');
      }
      deck.art.setY(Math.round(drop*70)).setAlpha(1-drop);
      for (const {floor,art} of shelves) {
        art.setVisible(true).setY(Math.round((1-drop)*54)).setAlpha(drop);
        floor.body!.enable=drop===1;
      }
      if (drop===1) {
        deck.art.setVisible(false);
        bridge.revealed=true;
      }
    }
  }
  private updateBladeRails() {
    const body=this.player.body as Phaser.Physics.Arcade.Body;
    const radius=19;
    for (const rail of this.bladeRails) {
      const {left,right,floorY,triggerX,highFirst}=rail;
      if (rail.startedAt===undefined && body.center.x>=triggerX && body.center.x<right) {
        rail.startedAt=this.clock;
        sound('rock-warning');
      }
      const elapsed=rail.startedAt===undefined ? -1 : this.clock-rail.startedAt;
      const speed=0.43;
      const travel=(right-left)/speed;
      const highY=floorY-88;
      const lowY=floorY-20;
      this.draw.fillStyle(0x493654).fillRect(right-5,highY-12,10,lowY-highY+24);
      this.draw.fillStyle(0xc29f85).fillRect(right+2,highY-12,2,lowY-highY+24);
      for (const [offset,laneY] of [[140,highFirst?highY:lowY],[745,highFirst?lowY:highY]]) {
        const movingFor=elapsed-offset;
        const warning=elapsed>=0 && movingFor<0;
        if (warning) {
          this.draw.fillStyle(0xffbb7c,.65).fillRect(right-7,laneY-4,4,8);
        }
        if (movingFor<0 || movingFor>travel) continue;
        const x=right-movingFor*speed;
        const spin=movingFor/66;
        this.draw.fillStyle(0xb77481).fillCircle(x,laneY,radius-4);
        this.draw.fillStyle(0xffcca3);
        for (let tooth=0;tooth<8;tooth++) {
          const angle=spin+tooth*Math.PI/4;
          this.draw.fillTriangle(
            x+Math.cos(angle-.19)*(radius-5),laneY+Math.sin(angle-.19)*(radius-5),
            x+Math.cos(angle+.26)*radius,laneY+Math.sin(angle+.26)*radius,
            x+Math.cos(angle+.36)*(radius-5),laneY+Math.sin(angle+.36)*(radius-5),
          );
        }
        this.draw.fillStyle(0x4d364e).fillCircle(x,laneY,6);
        const dx=x-Phaser.Math.Clamp(x,body.left,body.right);
        const dy=laneY-Phaser.Math.Clamp(laneY,body.top,body.bottom);
        if (dx*dx+dy*dy<radius*radius) this.die(x);
      }
    }
  }
  private updateSignalGate() {
    const gate=this.map.signalGate;
    if (!gate) return;
    const {x,y,triggerX}=gate;
    const body=this.player.body as Phaser.Physics.Arcade.Body;
    if (this.signalGateStartedAt===undefined && body.center.x>=triggerX && body.center.x<=x) {
      this.signalGateStartedAt=this.clock;
      sound('rock-warning');
    }

    const elapsed=this.clock-(this.signalGateStartedAt ?? this.clock);
    const fall=Phaser.Math.Clamp((elapsed-85)/150,0,1);
    const lift=Phaser.Math.Clamp((elapsed-675)/220,0,1);
    const warning=this.signalGateStartedAt!==undefined && lift<1;
    const housing=y-143;
    const bottom=housing+14+Math.round((y-housing-14)*(fall-lift));
    this.draw.fillStyle(0x242739).fillRect(x-22,housing-8,44,12);
    this.draw.fillStyle(warning ? 0xff6658 : 0x9ee1a4).fillRect(x-5,housing-6,10,5);
    for (let offset=-11;offset<=11;offset+=7) {
      this.draw.fillStyle(0xa46453).fillRect(x+offset,housing+4,4,bottom-housing-7);
      this.draw.fillStyle(0xf4bb83).fillRect(x+offset,housing+4,1,bottom-housing-7);
    }
    this.draw.fillStyle(0x73505a).fillRect(x-15,bottom-7,30,5);
    for (let offset=-12;offset<=12;offset+=8) {
      this.draw.fillStyle(0xe3a06e).fillTriangle(x+offset-3,bottom-3,x+offset+3,bottom-3,x+offset,bottom);
    }
    if (fall>lift && body.right>x-15 && body.left<x+15 && body.top<bottom && body.bottom>housing) {
      this.die(x);
    }
  }
  private updateReturnRoute(seconds: number) {
    const map=this.map;
    const route=map.returnRoute;
    if (!route) return;
    const body=this.player.body as Phaser.Physics.Arcade.Body;
    if (!this.returnShutter) {
      if (body.center.x<map.exit-18 || body.bottom<this.groundAt(map.exit)-30) return;
      this.returnShutter={x:Math.max(map.exit+175,body.right+135),startedAt:this.clock};
      this.exitFlag.setVisible(false);
      this.returnFlag?.setVisible(true);
      for (const {floor,art,route:direction} of this.routePlatforms) {
        floor.body!.enable=direction==='return';
        art.setVisible(direction==='return');
      }
      this.cameras.main.shake(210,.004);
      this.say('Wrong exit. Jump left to the green flag!');
      sound('bridge-snap');
    }

    const shutter=this.returnShutter;
    const drop=Phaser.Math.Clamp((this.clock-shutter.startedAt)/RETURN_SHUTTER_DELAY_MS,0,1);
    if (drop===1) shutter.x-=RETURN_SHUTTER_SPEED*seconds;
    const x=Math.round(shutter.x);
    const height=Math.round((H+80)*drop);
    this.draw.fillStyle(0x442a37).fillRect(x-11,-40,24,height);
    this.draw.fillStyle(0xb46b54).fillRect(x-9,-40,5,height);
    this.draw.fillStyle(0xf2c06e).fillRect(x-7,-40,2,height);
    for (let y=10;y<height-45;y+=28) {
      this.draw.fillStyle(0xe79b62).fillTriangle(x-10,y-8,x-24,y,x-10,y+8);
    }
    if (drop===1 && body.right>=shutter.x-24) {
      this.die(shutter.x);
      return;
    }

    const ground=this.groundAt(route.exit);
    if (Math.abs(body.center.x-route.exit)<34 && body.bottom>=ground-27 && body.bottom<=ground+4) this.win();
  }
  private moveGatekeeperThroughShelter(piece: Piece, seconds: number) {
    const shelter=this.map.bossShelter!;
    const {sprite}=piece;
    if (this.gatekeeperRetreat==='sheltered') {
      if (this.clock>=piece.timer) this.gatekeeperRetreat='returning';
      return;
    }

    const entering=this.gatekeeperRetreat==='entering';
    const target=entering?shelter:shelter-GATEKEEPER_EXIT_DISTANCE;
    const limit=GATEKEEPER_RETREAT_SPEED*seconds;
    const step=Phaser.Math.Clamp(target-sprite.x,-limit,limit);
    sprite.setX(sprite.x+step).setFlipX(!entering);
    (sprite.body as Phaser.Physics.Arcade.Body).updateFromGameObject();
    if (sprite.x!==target) return;

    if (entering) {
      this.gatekeeperRetreat='sheltered';
      piece.timer=this.clock+GATEKEEPER_SHELTER_MS;
    } else {
      this.gatekeeperRetreat=undefined;
      piece.direction=-1;
      sprite.setAlpha(1);
      this.say('The gatekeeper is back. One more stomp.');
    }
  }
  private tickRollingCoin(piece: Piece, seconds: number) {
    const {sprite,x,y,range}=piece;
    const lip=x+range;
    const playerBody=this.player.body as Phaser.Physics.Arcade.Body;
    const nearbyHeight=Math.abs(this.player.y-y)<34;

    if (piece.state===0) {
      if (!nearbyHeight || Math.abs(this.player.x-x)>70) return;
      piece.state=1;
      sound(610,.12,350);
    }

    const forward=piece.state===1;
    const target=forward ? lip : x;
    const step=ROLLING_COIN_SPEED*seconds;
    sprite.setX(Phaser.Math.Clamp(target,sprite.x-step,sprite.x+step));
    if (sprite.x===target) sprite.setAngle(0);
    else sprite.setAngle(sprite.angle+(forward ? 480 : -480)*seconds);
    (sprite.body as Phaser.Physics.Arcade.Body).updateFromGameObject();

    const stopped=(playerBody.blocked.down || playerBody.touching.down) && Math.abs(playerBody.velocity.x)<26;
    if (forward && sprite.x===lip && stopped && nearbyHeight &&
        this.player.x>=lip-58 && this.player.x<=lip+8) {
      piece.state=2;
      sound(370,.12,580);
    }
  }
  private tickReleasePlate(piece: Piece) {
    const plate=piece.releasePlate!;
    const {x,y}=piece;
    if (piece.state===0) {
      const pressed=this.isPlatePressed(plate.sprite.x,y);
      if (pressed===plate.pressed) return;
      plate.pressed=pressed;
      plate.sprite.setY(y+(pressed?2:0));
      if (pressed) {
        plate.sprite.setTint(0xffddb0);
        sound(380,.13,160);
      } else {
        plate.sprite.setTint(0xef6551);
        piece.state=1;
        piece.timer=this.clock+piece.warningMs;
        this.say('Stepping off the plate armed the spikes.');
      }
    }
    if (piece.state===1) {
      this.drawTrapWarning(x,y-1);
      if (this.clock>=piece.timer) this.raiseSpikes(piece);
    }
  }
  private tickPiece(piece: Piece, seconds: number) {
    const {type,sprite,x,y,range} = piece;
    const distance = this.player.x-x;
    if (!sprite.active) return;
    if (type==='rollingCoin') this.tickRollingCoin(piece,seconds);
    if (type==='releaseSpikes') this.tickReleasePlate(piece);
    if (type==='bridge' && piece.state===1) {
      sprite.setAngle(Math.round(Math.sin(this.clock/23)*3));
      if (this.clock>=piece.timer) {
        piece.state=2;
        this.dust.emitParticleAt(sprite.x, sprite.y-8, 5);
        (sprite.body as Phaser.Physics.Arcade.Body).checkCollision.none=true;
        sprite.setImmovable(false).setVelocity(20,155).setGravityY(600);
        this.tweens.add({targets:sprite,angle:38,duration:350});
      }
    }
    if (type==='bridge' && piece.state===2 && sprite.y>H+90) sprite.disableBody(true,true);
    if (type==='bait' && piece.state===1 && this.clock>=piece.timer) {
      piece.state=2;
      sprite.clearTint();
    }
    if (type==='spikes' || type==='jumpSpikes') {
      const body=this.player.body as Phaser.Physics.Arcade.Body;
      const inLane=body.bottom>=y-sprite.height && body.top<y;
      const activates=type==='jumpSpikes' ? body.velocity.y < -10 : inLane;
      if (piece.state===0 && activates && Math.abs(distance)<=SPIKE_TRIGGER_RANGE) {
        piece.state=1;
        piece.timer=this.clock+piece.warningMs;
        if (type==='jumpSpikes') this.say('Your jump armed the spikes.');
        sound(120,.13,78);
      }
      if (type==='jumpSpikes' && piece.state>0 && this.clock<piece.timer+650) {
        this.draw.fillStyle(0xa9442e,.9).fillRect(x-29,y-2,58,5);
        this.draw.fillStyle(0xffc875).fillRect(x-27,y-3,54,2);
      }
      if (piece.state===1) {
        this.drawTrapWarning(x,y-1);
        if (this.clock>=piece.timer) {
          this.raiseSpikes(piece);
          if (type==='jumpSpikes') this.dust.emitParticleAt(x,y-4,8);
        }
      }
    }
    if (type==='falling' || type==='doubleRock') {
      const decoy=type==='doubleRock' && !piece.decoyLanded;
      const dropX=decoy ? x+DECOY_ROCK_OFFSET : x;
      const triggerRange=decoy ? DOUBLE_ROCK_TRIGGER_RANGE : ROCK_TRIGGER_RANGE;
      if (piece.state===0 && Math.abs(distance)<=triggerRange) {
        piece.state=1;
        const warning=decoy ? DECOY_ROCK_WARNING_MS : ROCK_WARNING_MS;
        piece.timer=this.clock+(this.hard ? Math.round(warning*.78) : warning);
        sound('rock-warning');
      }
      if (piece.state===1) {
        this.drawTrapWarning(dropX,y-3);
        if (type==='doubleRock' && piece.decoyLanded) {
          this.draw.fillStyle(0xffd28e,.72).fillEllipse(x,y-1,58,8);
        }
        if (this.clock>=piece.timer) {
          piece.state=2;
          sprite.enableBody(true,dropX,32,true,true);
          sprite.setAlpha(decoy ? .65 : 1).setDepth(decoy ? 0 : 4);
          (sprite.body as Phaser.Physics.Arcade.Body).setAllowGravity(true);
          sprite.setMaxVelocity(0,1800).setVelocityY(1120).setGravityY(2250);
          piece.timer=this.clock+1120;
        }
      }
      if (piece.state===2) {
        const width=36+Phaser.Math.Clamp(sprite.y/y,0,1)*18;
        this.draw.fillStyle(0x392627,.45).fillEllipse(dropX,y-2,width,9);
        if (this.clock>piece.timer || sprite.y+sprite.height/2>=y) {
          this.dust.emitParticleAt(dropX,y,8);
          sound('rock-impact');
          if (decoy) {
            piece.decoyLanded=true;
            piece.state=1;
            piece.timer=this.clock+SECOND_ROCK_WARNING_MS;
            sprite.disableBody(false,true);
          } else {
            piece.state=3;
            sprite.disableBody(true,true);
          }
        }
      }
    }
    if (type==='enemy'||type==='hopper'||type==='flyer'||(type==='boss'&&sprite.visible)) {
      const boss = type==='boss';
      if (boss && this.gatekeeperRetreat) {
        this.moveGatekeeperThroughShelter(piece,seconds);
        return;
      }
      if (boss && this.clock<piece.timer) return;
      if (boss) sprite.setAlpha(1);
      const speed = boss ? 112 + piece.state*19 : type==='flyer'?92:67;
      let nextX = sprite.x+piece.direction*speed*seconds;
      if (Math.abs(nextX-x)>range) {
        nextX=x+Math.sign(nextX-x)*range;
        piece.direction *= -1;
      }
      const base = type==='flyer'?y:y-sprite.height/2;
      const bounce = type==='hopper'?Math.abs(Math.sin(this.clock/430))*35:type==='flyer'?Math.sin(this.clock/360)*10:0;
      sprite.setPosition(nextX,base-bounce).setFlipX(piece.direction<0);
      (sprite.body as Phaser.Physics.Arcade.Body).updateFromGameObject();
    }
    if (type==='chase') {
      if (range && distance>=range) {
        sprite.disableBody(true,true);
        return;
      }
      if (piece.state===0 && distance>40) {
        piece.state=1;
        (sprite.body as Phaser.Physics.Arcade.Body).reset(this.player.x-220,y-24);
        sprite.setVisible(true);
        sound(124,.22,60);
      }
      if (piece.state===1) {
        (sprite.body as Phaser.Physics.Arcade.Body).reset(sprite.x+224*seconds,sprite.y);
      }
    }
    if (type==='fakeExit' && piece.state===0 && Math.abs(distance)<39) {
      piece.state=1;
      sprite.setVisible(false);
      this.say('That flag was bait! Jump on the gatekeeper three times to open the real exit.');
      const boss = this.pieces.find(item=>item.type==='boss');
      if (boss) {
        boss.sprite.setPosition(boss.x,boss.y-boss.sprite.height/2).setVisible(true);
        if (boss.state===GATEKEEPER_STOMPS-1 && this.map.bossShelter!==undefined) {
          this.gatekeeperRetreat='entering';
          boss.sprite.setAlpha(.68);
          this.say('Two stomps saved. Wait for the gatekeeper to come out.');
        } else if (boss.state>0) {
          this.say('One stomp saved. Two more to open the exit.');
        }
      }
      sound(310,.21,75);
    }
  }
  update(_time: number,delta: number) {
    if (!this.player || !this.canPlay() || this.touch.portrait) return;
    this.clock+=delta;
    this.runMilliseconds+=delta;
    const seconds=Math.min(delta,48)/1000;
    const k=this.keys;
    const left=k.LEFT.isDown||k.A.isDown||this.touch.down('left');
    const right=k.RIGHT.isDown||k.D.isDown||this.touch.down('right');
    const direction=Number(right)-Number(left);
    const body=this.player.body as Phaser.Physics.Arcade.Body;
    const floor=(body.blocked.down||body.touching.down) && body.velocity.y>=0;
    if (floor) {
      this.lastGround=this.clock;
      if (!this.wasGrounded && this.fallSpeed>165) {
        this.landUntil=this.clock+(this.fallSpeed>430?105:65);
        this.dust.emitParticleAt(this.player.x,body.bottom, this.fallSpeed>430 ? 7 : 3);
        sound(145,.075,96);
      }
    }
    const pressingJump=k.SPACE.isDown||k.UP.isDown||k.W.isDown||this.touch.down('jump');
    const keyboardJump=[k.SPACE,k.UP,k.W].map(key=>Phaser.Input.Keyboard.JustDown(key)).some(Boolean);
    const jumpBuffer=this.touch.consumeJump() ? TOUCH_JUMP_BUFFER_MS : keyboardJump ? KEYBOARD_JUMP_BUFFER_MS : 0;
    if (jumpBuffer) {
      this.jumpBufferedUntil=Math.max(this.jumpBufferedUntil,this.clock+jumpBuffer);
    }
    const launched=this.clock<this.jumpBufferedUntil && this.clock-this.lastGround<96;
    if (launched) {
      this.player.setVelocityY(pressingJump ? -498 : -365);
      this.lastGround=-1000;
      this.jumpBufferedUntil=0;
      this.landUntil=0;
      if (floor) this.dust.emitParticleAt(this.player.x,body.bottom,4);
      sound(305,.15,450);
    } else if (!pressingJump && this.jumpHeld && body.velocity.y < -220) {
      this.player.setVelocityY(-220);
    }
    this.jumpHeld=pressingJump;
    this.wasGrounded=floor&&!launched;
    this.fallSpeed=Math.max(0,body.velocity.y);
    body.setGravityY(body.velocity.y>0 ? 390 : 0);

    const speed=body.velocity.x;
    const reversing=direction!==0 && Math.sign(speed)!==direction;
    const acceleration=floor ? (direction ? reversing ? 3250 : 2360 : 3100) : direction ? 1390 : 265;
    const shortcut=this.map.falseShortcut;
    const onBelt=!launched && floor && shortcut!==undefined &&
      body.right>shortcut[0] && body.left<shortcut[0]+shortcut[2] && Math.abs(body.bottom-shortcut[1])<=3;
    if (onBelt && !this.shortcutRevealed) {
      this.shortcutRevealed=true;
      this.say('Wrong way. Drop back to the lower path.');
      sound(280,.15,120);
    }
    const targetSpeed=direction*248-(onBelt?SHORTCUT_BELT_SPEED:0);
    const adjustment=Phaser.Math.Clamp(targetSpeed-speed,-acceleration*seconds,acceleration*seconds);
    this.player.setVelocityX(speed+adjustment);
    if (reversing && floor && Math.abs(speed)>175 && Math.abs(speed+adjustment)<=175) {
      this.dust.emitParticleAt(this.player.x,body.bottom,4);
    }
    if (Math.abs(body.velocity.x)>26) this.hero.setFlipX(body.velocity.x<0);
    if (this.player.x<14) this.player.setX(14).setVelocityX(0);
    this.syncHero(seconds,this.wasGrounded);
    if (this.player.y>H+46) { this.die(); return; }
    const map=this.map;
    this.scaleCamera=Phaser.Math.Linear(this.scaleCamera,this.scrollTarget(this.player.x),Math.min(1,seconds*8));
    this.positionCamera();
    if (floor) {
      const marker=map.checkpoints.find(x=>x>(this.checkpoint ?? -1) &&
        this.player.x>=x && this.player.x<x+57 && Math.abs(body.bottom-this.groundAt(x))<=3);
      if (marker!==undefined) this.saveCheckpoint(marker);
    }
    if (this.checkpointStatusUntil && this.clock>=this.checkpointStatusUntil) {
      this.checkpointStatusUntil=0;
      checkpointStatus.textContent='';
    }
    if (this.captionUntil && this.clock>this.captionUntil) {
      this.captionUntil=0;
      caption.textContent='';
    }
    map.lines.forEach(([x,line],i)=>{
      if (this.player.x>=x && this.player.x<x+70 && !this.lines.has(i)) {
        this.lines.add(i);
        this.say(line);
      }
    });
    this.draw.clear();
    if (this.easyOpening && this.player.x>=594 && this.landingArt.length) {
      this.landingArt.forEach(object=>object.setVisible(true));
      this.landingArt=[];
    }
    this.pieces.forEach(piece=>this.tickPiece(piece,seconds));
    this.updateRails();
    this.updateSlidingLedges();
    this.updateBladeRails();
    this.updateFloodBridges();
    this.updateEscapeGate(seconds);
    this.updateSignalGate();
    this.updateReturnRoute(seconds);
    if (this.dead || this.finishOpen) return;
    const boss=this.pieces.find(piece=>piece.type==='boss');
    if (boss?.sprite.active && boss.sprite.visible) {
      const x=Math.round(boss.sprite.x)-15;
      const y=Math.round(boss.sprite.y-boss.sprite.height/2)-13;
      this.draw.fillStyle(0x39262f).fillRect(x-2,y-2,34,10);
      for (let i=0;i<GATEKEEPER_STOMPS;i++) {
        this.draw.fillStyle(i<GATEKEEPER_STOMPS-boss.state?0xffce7a:0x73525b).fillRect(x+i*11,y,8,6);
      }
    }
    if (!map.returnRoute && this.player.x>=map.exit-12 && this.player.y>215 && (!boss||!boss.sprite.active)) this.win();
  }
}

const game = new Phaser.Game({
  type:Phaser.AUTO,
  parent:'stage',
  width:W,
  height:H,
  backgroundColor:'#6ba7ef',
  pixelArt:true,
  roundPixels:true,
  scale:{mode:Phaser.Scale.RESIZE},
  physics:{default:'arcade',arcade:{gravity:{x:0,y:1080}}},
  scene:Adventure,
});

const screen = document.querySelector<HTMLElement>('#screen')!;
screen.addEventListener('click', () => {
  if (!nativeApp && document.fullscreenEnabled && !document.fullscreenElement) {
    void screen.requestFullscreen().catch(() => {
      // Embedded browsers can deny the request; the viewport layout still fills the window.
    });
  }
}, {capture:true,once:true});

document.addEventListener('fullscreenchange', () => {
  requestAnimationFrame(() => game.scale.refresh());
});

if (import.meta.env.DEV) Object.assign(window, { trapGame: game });
