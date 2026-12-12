export function environment(drivers, send) {
  const choices = [...drivers.keys()];
  let revision;
  return async function sync() {
    const config = await send({ command: "sync", choices, revision });
    const driver = drivers.get(config.snapshot);
    if (config.check || revision !== config.revision) {
      const ready = driver ? await driver.check().catch(() => false) : false;
      await send({ command: "sync", choices, revision: config.revision, ready });
      revision = config.revision;
    }
    return { driver, revision: config.revision };
  };
}
