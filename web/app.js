import { MidiDataLogger } from "./data_logger.js";
import { drawHistogram } from "./histogram.js";

const logger = new MidiDataLogger();
const canvas = document.getElementById("histogram-canvas");
const logElement = document.getElementById("log");

// No initial logger.add() or drawHistogram() here to wait for actual data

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
  // const mySynth = WebMidi.getInputByName("TYPE NAME HERE!")

  mySynth.channels[1].addListener("noteon", e => {
    logElement.innerHTML += `${e.note.identifier} (velocity: ${e.rawVelocity}) <br>`;
    logger.noteOn(e.note.identifier);

    console.log(e);
  });

  mySynth.channels[1].addListener("noteoff", e => {
    logger.noteOff(e.note.identifier);
    console.log("Logged noteoff:", logger.getAll());
    drawHistogram(canvas, logger.getAll());
    logElement.innerHTML += `${e.note.identifier} <br>`;
    console.log(e);
  });
}
