function evaluate(findings) {
  let score = 0;

  findings.forEach(f => {
    if (f.severity === 'CRITICAL') score += 100;
    if (f.severity === 'HIGH') score += 70;
    if (f.severity === 'MEDIUM') score += 40;
  });

  return {
    score,
    blocked: score >= 100
  };
}

module.exports = { evaluate };
