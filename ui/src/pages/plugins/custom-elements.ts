import "@solidjs/web";

declare module "@solidjs/web" {
  namespace JSX {
    interface IntrinsicElements {
      "aurotrone-plugin-manager": HTMLAttributes<HTMLElement>;
      "aurotrone-plugin-catalog-skeleton": HTMLAttributes<HTMLElement>;
      "aurotrone-plugin-settings-editor": HTMLAttributes<HTMLElement>;
      "aurotrone-plugin-credential-editor": HTMLAttributes<HTMLElement>;
    }
  }
}
