/**
 * Punto de entrada de dist-server/server.cjs.
 *   (sin argumentos)  -> servidor normal (panel + bot)
 *   --supervisor      -> vigilante: arranca el servidor y lo vuelve a levantar si se cae
 *   --update          -> busca, verifica e instala una actualizacion ("Actualizar ShadyFC.bat")
 * Los modulos se cargan bajo demanda para que el vigilante no abra la base de datos ni el panel.
 */
const args = process.argv.slice(2);

if (args.includes('--supervisor')) {
  void import('./supervisor.js').then((m) => m.runSupervisor());
} else if (args.includes('--update')) {
  void import('./updater.js').then((m) => m.runUpdateFromCommandLine());
} else {
  void import('./index.js');
}
