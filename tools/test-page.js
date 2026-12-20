'use strict';
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const g = ctx.createLinearGradient(0, 0, 180, 120);
g.addColorStop(0, '#ff7a59');
g.addColorStop(1, '#7a5cff');
ctx.fillStyle = g;
ctx.fillRect(0, 0, 180, 120);
ctx.fillStyle = '#fff';
ctx.beginPath();
ctx.arc(50, 40, 16, 0, Math.PI * 2);
ctx.fill();
cv.toBlob((blob) => {
  document.getElementById('blobImg').src = URL.createObjectURL(blob);
});
