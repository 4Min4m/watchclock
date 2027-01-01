/** Plain HTML for when the server can't render the app at all: no scripts or styles from the build. */
export function renderErrorPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Something went wrong — WatchClock</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <style>
      body { font: 15px/1.6 system-ui, -apple-system, sans-serif; background: #0e0e10; color: #e9e9ea; display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; box-sizing: border-box; }
      main { max-width: 26rem; text-align: center; }
      .name { font-weight: 700; } .name b { color: #d9a954; }
      h1 { font-size: 1.75rem; margin: 1.5rem 0 0.5rem; }
      p { color: #a9a9b0; margin: 0 0 1.75rem; }
      a { color: #d9a954; }
      .actions a { display: inline-block; margin: 0.25rem; padding: 0.6rem 1.2rem; border-radius: 0.6rem; border: 1px solid #3a3a40; color: #e9e9ea; text-decoration: none; }
      .actions .primary { background: #d9a954; border-color: #d9a954; color: #0e0e10; font-weight: 600; }
    </style>
  </head>
  <body>
    <main>
      <div class="name">Watch<b>Clock</b></div>
      <h1>We'll be right back</h1>
      <p>This page didn't load. Your shows and history are safe. Please try again in a few minutes.</p>
      <div class="actions"><a class="primary" href="">Try again</a><a href="/">Go home</a></div>
      <p style="margin-top:1.75rem">Still broken? <a href="mailto:watchclockapp@gmail.com">Tell us</a></p>
    </main>
  </body>
</html>`;
}
