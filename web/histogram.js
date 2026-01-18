let chartInstance = null;

export function drawHistogram(canvas, data) {
  if (!canvas || !data) return;

  const numBins = 20;
  const bins = new Array(numBins).fill(0);
  const labels = new Array(numBins).fill(0).map((_, i) => (i / numBins).toFixed(2));

  data.forEach(item => {
    let binIndex = Math.floor(item * numBins);
    if (binIndex >= numBins) binIndex = numBins - 1;
    if (binIndex < 0) binIndex = 0;
    bins[binIndex]++;
  });

  console.log(bins);

  if (chartInstance) {
    chartInstance.data.datasets[0].data = bins;
    chartInstance.update('none'); // Update without animation for performance
  } else {
    chartInstance = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [{
          data: bins,
          backgroundColor: '#4c74af',
          borderWidth: 1
        }]
      },
      options: {
        plugins: {legend: {display: false}},
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            title: {
              display: true,
              text: 'Number of Notes'
            },
            beginAtZero: true,
            grid: {
              display: false
            },
            ticks: {
              display: true,
              precision: 0
            }
          },
          x: {
            title: {
              display: true,
              text: 'Note Duration'
            }
          }
        },
        animation: false
      }
    });
  }
}
