import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  tanstackStart: {
    server: { 
      entry: "server",
      // 👈 این خط طلایی را اضافه کن تا نیترو بفهمد مقصد ورسل است:
      preset: "vercel" 
    },
  },
});