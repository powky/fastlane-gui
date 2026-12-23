// The ready-made actions: what the panel can do with an app that has no lanes of its own. This is how each one looks
// and what it needs. What it does is in recipes/fastlane/Fastfile, and only the Mac runs it.

const NOTES = { id: 'notes', type: 'text', label: 'Novedades', help: 'Las ven los testers en Google Play.', max: 500 };

export const RECIPES = {
  'google-play': {
    lane: ['android', 'google_play'], platform: 'android', group: 'release', where: 'mac', audience: 'testers', label: 'Prueba en Google Play',
    description: 'Compila el bundle, lo firma y lo publica en la pista de prueba que elijas.', needs: ['google', 'signing'], bumps: ['android'], phases: 'android-release', files: ['aab'],
    inputs: [{ id: 'track', type: 'choice', label: 'Pista', options: [{ value: 'internal', label: 'Interna' }, { value: 'alpha', label: 'Cerrada' }], default: 'internal' }, NOTES],
  },
  testflight: {
    lane: ['ios', 'testflight_beta'], platform: 'ios', group: 'release', where: 'mac', audience: 'testers', label: 'TestFlight',
    description: 'Archiva la app, la firma y la sube a TestFlight.', needs: ['apple'], bumps: ['ios'], phases: 'ios-release', files: ['ipa'], inputs: [],
  },
  'android-bundle': {
    lane: ['android', 'bundle_only'], platform: 'android', group: 'build', where: 'mac', audience: null, label: 'Bundle de Google Play',
    description: 'El AAB firmado, sin subirlo.', needs: ['signing'], bumps: [], phases: 'android-build', files: ['aab'], inputs: [],
  },
  'android-apk': {
    lane: ['android', 'apk_only'], platform: 'android', group: 'build', where: 'mac', audience: null, label: 'APK para instalar a mano',
    description: 'Para mandarlo y probarlo sin tienda.', needs: ['signing'], bumps: [], phases: 'android-build', files: ['apk'], inputs: [],
  },
  'google-play-status': {
    lane: ['android', 'google_play_status'], platform: 'android', group: 'checks', where: 'mac-light', audience: null, label: 'Qué hay en Google Play',
    description: 'Lo que tiene cada pista. No cambia nada, y sirve para saber si la cuenta tiene acceso.', needs: ['google'], bumps: [], phases: [], files: [], inputs: [],
  },
};

/** What a recipe needs, by name, and how to get it. */
export const NEEDS = {
  google: {
    label: 'Google Play',
    steps: [
      'En Google Cloud, activa «Google Play Android Developer API» en un proyecto.',
      'Crea ahí una cuenta de servicio (IAM y administración → Cuentas de servicio) y bájale una llave JSON. Guárdala en tu Mac, fuera de cualquier repositorio.',
      'En Play Console → Usuarios y permisos, invita el correo de esa cuenta, solo a esta app y solo con «Lanzar apps a los segmentos de pruebas».',
      'La primera versión de una app nueva se sube a mano en Play Console: hasta entonces la API no la conoce.',
    ],
    link: { label: 'Abrir Google Cloud', url: 'https://console.cloud.google.com/iam-admin/serviceaccounts' },
  },
  signing: {
    label: 'Firma de Android',
    steps: [
      'Es la llave de subida: Google comprueba con ella que el bundle es tuyo. Si ya publicaste la app, usa la misma.',
      'Se indica con un key.properties, que lleva storeFile, storePassword, keyAlias y keyPassword.',
      'Guarda una copia de la llave y de ese archivo en tu gestor de contraseñas.',
    ],
  },
  apple: {
    label: 'App Store Connect',
    steps: [
      'En App Store Connect → Usuarios y acceso → Integraciones, crea una llave de API de equipo con el rol «App Manager».',
      'Baja el archivo .p8: Apple solo lo deja bajar una vez. Anota el Key ID y el Issuer ID.',
      'El Team ID está en developer.apple.com → Membership.',
      'La app tiene que existir en App Store Connect, y Xcode debe tener abierta tu cuenta de Apple, que es la que firma.',
    ],
    link: { label: 'Abrir App Store Connect', url: 'https://appstoreconnect.apple.com/access/integrations/api' },
  },
};

export const KINDS = { expo: 'Expo', 'react-native': 'React Native', flutter: 'Flutter', android: 'Android', xcode: 'Xcode' };

/** The recipes that work with each kind of project. */
export function recipesFor(kind) {
  const android = kind !== 'xcode';
  const ios = kind !== 'android';
  return Object.entries(RECIPES)
    .filter(([, recipe]) => (recipe.platform === 'android' ? android : ios))
    .map(([id]) => id);
}
