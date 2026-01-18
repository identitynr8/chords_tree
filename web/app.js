import { MidiDataLogger } from "./data_logger.js";
import { drawHistogram } from "./histogram.js";

const logger = new MidiDataLogger();
const plotElement = document.getElementById("histogram-plot");
const logElement = document.getElementById("log");


// Enable WebMidi.js and trigger the onEnabled() function when ready.
WebMidi
  .enable()
  .then(onEnabled)
  .catch(err => alert(err));

function onEnabled() {
  if (WebMidi.inputs.length < 1) {
    logElement.innerHTML += "No device detected.";
  } else {
    WebMidi.inputs.forEach((device, index) => {
      logElement.innerHTML += `${index}: ${device.name} <br>`;
    });
  }

  const mySynth = WebMidi.inputs[0];

  mySynth.channels[1].addListener("noteon", e => {
    logger.noteOn(e.note.identifier);
  });

  mySynth.channels[1].addListener("noteoff", e => {
    logger.noteOff(e.note.identifier);
    drawHistogram(plotElement, logger.getAll());
  });
}
