const fs = require('fs');

function generateReport(findings, score) {
  const html = `
  <html>
  <body>
    <h1>Artifact Security Report</h1>
    <h2>Risk Score: ${score}</h2>
    <ul>
      ${findings.map(f => `<li>${f.type} - ${f.severity}</li>`).join('')}
    </ul>
  </body>
  </html>
  `;

  fs.writeFileSync('artifact-report.html', html);
}

module.exports = { generateReport };
