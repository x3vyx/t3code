/** Lets work nobody waits for stand back while a project is read for someone who does. */
export class DiskTurns {
  #urgent = 0;
  #waiting: Array<() => void> = [];

  begin() {
    this.#urgent++;
  }

  end() {
    if (--this.#urgent > 0) return;
    for (const go of this.#waiting.splice(0)) go();
  }

  /** Undefined when it can go on at once. */
  next(): Promise<void> | undefined {
    if (this.#urgent === 0) return undefined;
    return new Promise((resolve) => {
      this.#waiting.push(resolve);
    });
  }
}
