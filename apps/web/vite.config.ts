import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins:[react()],
  build:{
    rollupOptions:{
      output:{
        // Split stable third-party code from the application shell. No source
        // imports or routes change, so /store keeps its eager identity and its
        // no-/auth/me behaviour. This is intentionally not a chunk-size limit
        // increase: the warning must disappear because code is actually split.
        manualChunks(id){
          const normalized=String(id).replace(/\\/g,'/');
          if(!normalized.includes('node_modules')){
            if(!normalized.includes('/src/features/'))return;
            const file=normalized.split('/').pop()||'';
            if(/Store(Checkout|Order|Account)|PublicStorefront|publicStorefront/.test(file))return 'storefront';
            if(/CatalogWorkspace|catalog\.css/.test(file))return 'catalog';
            if(/AdminControlCenter|controlCenter\.css/.test(file))return 'admin';
            return 'features';
          }
          if(/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id))return 'react-vendor';
          if(/node_modules[\\/]lucide-react[\\/]/.test(id))return 'icons';
          return 'vendor';
        },
      },
    },
  },
});
