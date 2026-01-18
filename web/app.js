import { MidiDataLogger } from "./data_logger.js";
import { drawHistogram } from "./histogram.js";

const logger = new MidiDataLogger();
const plotElement = document.getElementById("histogram-plot");
const statusBadge = document.getElementById("connection-status");
const deviceList = document.getElementById("device-list");
const webMidiInputIx = null;


// Enable WebMidi.js and trigger the onEnabled() function when ready.
WebMidi
  .enable()
  .then(onEnabled)
  .catch(err => {
    alert(err);
    statusBadge.innerText = "Error";
  });

function onEnabled() {
  if (WebMidi.inputs.length < 1) {
    deviceList.innerHTML = "No device detected.";
  } else {
    statusBadge.innerText = "Connected";
    statusBadge.className = "status-badge status-connected";
    deviceList.innerHTML = "<strong>Active Devices:</strong><ul>";
    WebMidi.inputs.forEach((device, index) => {
      console.log(device);
      deviceList.innerHTML += `<li>${index}: ${device.manufacturer} ${device.name}</li>`;
    });
    deviceList.innerHTML += "</ul>";
  }

  const mySynth = WebMidi.inputs[0];
  if (!mySynth) return;
  mySynth.channels[1].addListener("noteon", e => {
    logger.noteOn(e.note.identifier);
  });

  mySynth.channels[1].addListener("noteoff", e => {
    logger.noteOff(e.note.identifier);
    drawHistogram(plotElement, logger.getAll());
  });
}
