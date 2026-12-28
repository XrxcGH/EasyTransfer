// Sets the saved mode before the first paint. The page's security policy allows no inline scripts, so this is a file.
document.documentElement.dataset.theme = localStorage.getItem('filefall.mode') === 'light' ? 'light' : 'dark'
if (navigator.userAgent.includes('Mac OS')) document.documentElement.classList.add('mac')
