import base from '../playwright.config.mjs'
export default {...base,testDir:'../e2e',outputDir:'./runs-'+(process.env.SIDE||'after'),use:{...base.use,baseURL:'http://127.0.0.1:54161'},webServer:{command:'node serve.mjs '+(process.env.SIDE||'after'),url:'http://127.0.0.1:54161/apex/'}}
