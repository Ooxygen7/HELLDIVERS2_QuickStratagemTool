import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  Badge, Banner, Button, ButtonGroup, Card, Dialog, Heading, Icon, Kbd, NumberInput,
  Section, SideNav, Stack, Text, TextInput, Theme, ToggleButton, Toolbar,
} from '@astryxdesign/core';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import {
  Settings, Library, Monitor, Heart, Languages, Minus, X, ChevronDown, Plus, Lock,
  LockOpen, Radio, Scan, Crosshair, Keyboard, GripVertical, Star, Check, Trash2, Upload,
} from 'lucide-react';

// Each fragment is rendered by the official library. A slot keeps the existing
// controller's DOM nodes, IDs and handlers when composing these building blocks.
export const slot = 'HD2AstryxContent';
let fragmentId=0;
const icons = {settings:Settings,library:Library,monitor:Monitor,heart:Heart,languages:Languages,
  minus:Minus,x:X,'chevron-down':ChevronDown,plus:Plus,lock:Lock,unlock:LockOpen,radio:Radio,
  scan:Scan,crosshair:Crosshair,keyboard:Keyboard,drag:GripVertical,star:Star,check:Check,
  trash:Trash2,upload:Upload};
export function renderIcon(name) {
  if (!icons[name]) throw Error('Unknown UI icon '+name);
  return renderToStaticMarkup(h(Icon,{icon:icons[name],size:'md','aria-hidden':true}));
}
export function fragment(kind, opts={}) {
  const label = opts.label || '';
  let node;
  switch (kind) {
    case 'Button': node=h(Button,{label,variant:opts.variant||'secondary',size:opts.size||'md'},slot); break;
    case 'ToggleButton': node=h(ToggleButton,{label:slot,isPressed:!!opts.pressed}); break;
    case 'TextInput':
    case 'NumberInput': node=h(kind==='NumberInput'?NumberInput:TextInput,{id:opts.id,label,isLabelHidden:true}); break;
    case 'Dialog': node=h(Dialog,{isOpen:!!opts.inline,isInline:!!opts.inline,onOpenChange(){},width:'100%',padding:0},slot); break;
    case 'Card': node=h(Card,{padding:0},slot); break;
    case 'Kbd': node=h(Kbd,{keys:slot}); break;
    case 'ButtonGroup': node=h(ButtonGroup,null,slot); break;
    case 'Section': node=h(Section,{padding:0},slot); break;
    case 'SideNav': node=h(SideNav,{'aria-label':label},slot); break;
    case 'Toolbar': node=h(Toolbar,{label,startContent:slot,gap:0}); break;
    case 'Heading': node=h(Heading,{level:opts.level||2},slot); break;
    case 'Stack': node=h(Stack,{gap:0},slot); break;
    case 'Badge': node=h(Badge,{label:slot}); break;
    case 'Banner': node=h(Banner,{status:'info',title:slot,collapsible:false,isDismissable:false}); break;
    case 'Text': node=h(Text,null,slot); break;
    default: throw Error('Missing Astryx renderer for '+kind);
  }
  const html=renderToStaticMarkup(h(Theme,{theme:neutralTheme,mode:'dark'},node),{
    identifierPrefix:'ax-'+(++fragmentId)+'-',
  });
  // The document carries the neutral theme attributes, so there's no need for
  // a repeated theme provider wrapper around each individual static fragment.
  return html.slice(html.indexOf('>')+1,-6);
}
export const iconNames=Object.keys(icons);
