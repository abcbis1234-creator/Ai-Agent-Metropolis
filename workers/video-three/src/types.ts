export type Actor = {
  id: string;
  color: string;
  face_texture?: string;
  skin?: string;
  hat?: 'cap' | 'phones' | 'none';
  hair?: 'buns' | 'cap';
  voice?: string;
};

export type ShotCard = {
  title: string;
  subtitle?: string;
  accent?: string;
  position?: 'top' | 'center';
};

export type Shot = {
  start_frame?: number;
  duration_frames: number;
  camera_move: string;
  character_id?: string | null;
  character_expression?: string;
  reactions?: Record<string, string>;
  framing?: 'wide' | 'medium' | 'close';
  action?: 'wave' | 'reach' | 'look_up';
  card?: ShotCard;
  stage?: {camera:number[][]; poses:Record<string,number[][]>; claw?:number[][]; coin?:number[][]; set?: 'pit'|'tray'|'console'; speaker?:string; link?:number; puppy?:number[][]};
};

export type Episode = {
  style?: 'prize';
  title: string;
  scenes: Shot[];
  characters: Actor[];
  captions: {word: string; start_time: number; end_time: number}[];
  // Optional keyframes for a floating light prop. Coordinates are in world units.
  lights?: {color: string; keys: {frame: number; x: number; y: number; z: number; scale: number}[]}[];
  narration?: {
    audio: string;
    voice?: string;
    durationSeconds?: number;
    voices?: Record<string, string>;
  };
};
