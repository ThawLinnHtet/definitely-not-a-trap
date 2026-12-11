
export type Difficulty = 'easy' | 'hard';
export type Surface = readonly [x: number, y: number, width: number];
export type Kind = 'bridge' | 'coinBridge' | 'bait' | 'spikes' | 'jumpSpikes' | 'releaseSpikes' | 'falling' | 'doubleRock' | 'chase' | 'enemy' | 'hopper' | 'flyer' | 'coin' | 'rollingCoin' | 'fakeExit' | 'boss';
type ObjectData = readonly [kind: Kind, x: number, y: number, range?: number, warningMs?: number];

export type BladeRail = { left: number; right: number; floorY: number; triggerX: number; highFirst: boolean };
export type FloodBridge = { deck: Surface; triggerX: number; shelves: Surface[] };
type Platform = { x: number; y: number; travel: number; channel: string };
type Switch = { x: number; y: number; channel: string; mounted: boolean };

interface Level {
  tint: number;
  backdrop?: string;
  start: number;
  checkpoints: number[];
  quickCheckpoint?: { x: number; end: number };
  exit: number;
  bossShelter?: number;
  falseShortcut?: Surface;
  escapeGate?: { x: number; y: number; triggerX: number };
  signalGate?: { x: number; y: number; triggerX: number };
  returnRoute?: { exit: number; surfaces: Array<{ surface: Surface; route: 'outbound' | 'return' }> };
  surfaces: Surface[];
  vanishingSurfaces: Surface[];
  ceilingSpikes: Surface[];
  bladeRails: BladeRail[];
  floodBridges: FloodBridge[];
  slidingLedges: Array<{ surface: Surface; triggerX: number; shift: number }>;
  brakeZones: Surface[];
  platforms: Platform[];
  switches: Switch[];
  objects: ObjectData[];
  lines: Array<readonly [number, string]>;
}

interface Property { name: string; value: string | number | boolean }
interface MapObject { type: string; x: number; y: number; width: number; properties?: Property[] }
interface TiledMap { properties: Property[]; layers: Array<{name: string; objects: MapObject[]}> }

const files = import.meta.glob<string>('./maps/*.tmj', { query: '?raw', eager: true, import: 'default' });
const property = (properties: Property[] | undefined, name: string) =>
  properties?.find(item => item.name === name)?.value;

const kinds = new Set<string>(['bridge','coinBridge','bait','spikes','jumpSpikes','releaseSpikes','falling','doubleRock','chase','enemy','hopper','flyer','coin','rollingCoin','fakeExit','boss']);

export function isCollectible(type: Kind | undefined) {
  return type==='coin' || type==='rollingCoin';
}

function readMap(source: string): Level {
  const map: TiledMap = JSON.parse(source);
  const layer = (name: string) => map.layers.find(item => item.name === name)?.objects ?? [];
  const objects = layer('Objects');
  const gate = objects.find(item => item.type === 'escapeGate');
  const signalGate = objects.find(item => item.type === 'signalGate');
  const quickCheckpoint = objects.find(item => item.type === 'quickCheckpoint');
  const terrain = layer('Surfaces');
  const returnExit = objects.find(item => item.type === 'returnExit');
  const surface = ({x, y, width}: MapObject): Surface => [x, y, width];
  const shortcut = terrain.find(item => item.type === 'falseShortcut');
  const point = (type: string) => {
    const marker = objects.find(item => item.type === type);
    if (!marker) throw new Error(`Level needs a ${type} object`);
    return marker.x;
  };
  return {
    tint: Number(property(map.properties, 'tint')),
    backdrop: property(map.properties, 'backdrop')?.toString(),
    start: point('start'),
    checkpoints: objects.filter(item => item.type === 'checkpoint' || item.type === 'quickCheckpoint').map(item => item.x),
    quickCheckpoint: quickCheckpoint && { x: quickCheckpoint.x, end: quickCheckpoint.x + quickCheckpoint.width },
    exit: point('exit'),
    bossShelter: objects.find(item=>item.type==='bossShelter')?.x,
    falseShortcut: shortcut && [shortcut.x,shortcut.y,shortcut.width],
    escapeGate: gate && { x: gate.x, y: gate.y, triggerX: gate.x+gate.width },
    signalGate: signalGate && { x: signalGate.x, y: signalGate.y, triggerX: signalGate.x-signalGate.width },
    platforms: objects.filter(item=>item.type==='platform').map(({x,y,properties})=>({
      x,y,travel:Number(property(properties,'range')),channel:String(property(properties,'channel')),
    })),
    switches: objects.filter(item=>item.type==='switch').map(({x,y,properties})=>({
      x,y,channel:String(property(properties,'channel')),mounted:property(properties,'mounted')===true,
    })),
    returnRoute: returnExit && {
      exit: returnExit.x,
      surfaces: terrain.flatMap<{ surface: Surface; route: 'outbound' | 'return' }>(item => {
        if (item.type === 'outboundSurface') return [{ surface: surface(item), route: 'outbound' }];
        if (item.type === 'returnSurface') return [{ surface: surface(item), route: 'return' }];
        return [];
      }),
    },
    surfaces: terrain.filter(item => item.type !== 'vanishingSurface' && (!returnExit ||
      (item.type !== 'outboundSurface' && item.type !== 'returnSurface'))).map(surface),
    vanishingSurfaces: terrain.filter(item => item.type === 'vanishingSurface').map(surface),
    ceilingSpikes: objects.filter(item => item.type === 'ceilingSpikes').map(surface),
    bladeRails: objects.filter(item => item.type === 'bladeRail').map(({x,y,width,properties}) => ({
      left:x, right:x+width, floorY:y, triggerX:Number(property(properties,'triggerX')),
      highFirst:property(properties,'highFirst')===true,
    })),
    floodBridges: objects.filter(item => item.type === 'floodBridge').map(item => ({
      deck: surface(item), triggerX:Number(property(item.properties,'triggerX')),
      shelves:objects.filter(shelf => shelf.type === 'floodShelf' &&
        property(shelf.properties,'channel')===property(item.properties,'channel')).map(surface),
    })),
    slidingLedges: objects.filter(item => item.type === 'slidingLedge').map(item => ({
      surface: surface(item), triggerX: Number(property(item.properties, 'triggerX')),
      shift: Number(property(item.properties, 'shift')),
    })),
    brakeZones: objects.filter(item=>item.type==='brakeZone').map(({x,y,width})=>[x,y,width]),
    objects: objects.filter(({type}) => kinds.has(type)).map(item => {
      const warningMs = property(item.properties, 'warningMs');
      return [item.type as Kind, item.x, item.y, Number(property(item.properties, 'range') ?? 0),
        warningMs === undefined ? undefined : Number(warningMs)];
    }),
    lines: layer('Narrator').map(item => [item.x, String(property(item.properties, 'text'))]),
  };
}

export const levels = Object.keys(files).sort().map(file => readMap(files[file]));

const hardFiles = import.meta.glob<string>('./maps/hard/*.tmj', { query: '?raw', eager: true, import: 'default' });
const hardLevels = Object.keys(hardFiles).sort().map(file => readMap(hardFiles[file]));

export function levelsFor(difficulty: Difficulty) {
  return difficulty === 'hard' ? hardLevels : levels;
}
