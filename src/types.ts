export type Target = {
  host: string;
  port: number;
  title?: string;
  roomId?: string;
  ownerId?: string;
};
export type Guest = { attempt: string; id: string; name: string; code: string };
export type Message = {
  key: string;
  mine: boolean;
  name: string;
  text: string;
  seq: number;
  size?: number;
  bytes: number;
  ready: boolean;
  busy: boolean;
};
export type Session = {
  title: string;
  hosting: boolean;
  hotspot?: string;
  port: number;
  status: string;
  error: string;
  code: string;
  admitted: boolean;
  pending?: Guest[];
  messages?: Message[];
};
export type State = {
  session?: Session;
  rooms?: Target[];
  addresses?: string[];
  info?: string;
  invite?: Target;
  notice?: string;
  trusted?: { key: string; value: string }[];
  image?: string;
};
