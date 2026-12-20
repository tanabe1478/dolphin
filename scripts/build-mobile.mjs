import {build} from 'vite';
await build({publicDir:false,build:{outDir:'dist/mobile',emptyOutDir:true,
  lib:{entry:'ui/mobile.tsx',formats:['iife'],name:'DolphinMobile',fileName:()=> 'mobile.js',cssFileName:'mobile'},
},define:{'process.env.NODE_ENV':'"production"'}});
