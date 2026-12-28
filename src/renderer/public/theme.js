// Sets the saved theme before the first paint. The page's security policy allows no inline scripts, so this is a file.
document.documentElement.dataset.theme = localStorage.getItem('easytransfer.theme') === 'light' ? 'light' : 'dark'
if (localStorage.getItem('easytransfer.themeColors') === 'graphite') document.documentElement.dataset.themeColors = 'graphite'
if (navigator.userAgent.includes('Mac OS')) document.documentElement.classList.add('mac')
