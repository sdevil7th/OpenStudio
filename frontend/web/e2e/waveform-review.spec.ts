import {expect,test} from '@playwright/test'
import {wav} from '../wav'

test.use({viewport:{width:420,height:892},hasTouch:true,deviceScaleFactor:3})

test('both pulse tracks have visible waveforms during tempo review and after reopening',async({page})=>{
  await page.goto('/')
  const files=['Drums','Lead'].map((name,index)=>{
    const samples=new Float32Array(24*48000)
    for(let start=7680;start<samples.length;start+=15000){
      for(let i=0;i<750;i++) samples[start+i]=(index ? .65 : .55)*Math.exp(-i/120)
    }
    return {name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([samples]))}
  })
  await page.getByLabel('Import audio file').setInputFiles(files)
  await page.getByRole('button',{name:'Import selected tracks',exact:true}).click()
  await page.getByRole('button',{name:'Review',exact:true}).click()

  // A ready flag alone could mask a transparent or flat canvas. Count the
  // separate attacks within the viewport and compare the two source heights.
  async function visiblePeaks(){
    const canvases=page.locator('.audio-clip canvas[data-ready="true"]')
    await expect(canvases).toHaveCount(2)
    const peaks=await canvases.evaluateAll(list=>list.map(el=>{
      const canvas=el as HTMLCanvasElement
      const rect=canvas.getBoundingClientRect()
      const height=canvas.height
      const width=Math.min(canvas.width,Math.floor((innerWidth-rect.left)*canvas.width/rect.width))
      if(width<=0||rect.height<=0||rect.top>=innerHeight||rect.bottom<=0) throw Error('Waveform is offscreen.')
      const {data}=canvas.getContext('2d')!.getImageData(0,0,width,height)
      let previous=false,count=0,tallest=0
      for(let x=0;x<width;x++){
        let y=0
        while(y<height/2 && !data[4*(y*width+x)+3]) y++
        const above=y<height*.4
        if(above&&!previous)count++
        previous=above
        tallest=Math.max(tallest,height/2-y)
      }
      return {count,tallest}
    }))
    expect(peaks[0].count).toBeGreaterThan(6)
    expect(peaks[1].count).toBe(peaks[0].count)
    expect(peaks[1].tallest).toBeGreaterThan(peaks[0].tallest)
    return peaks
  }

  const before=await visiblePeaks()
  await page.getByRole('button',{name:'Use 192',exact:true}).click()
  const tempo=page.getByLabel('Tempo in beats per minute',{exact:true})
  await expect(tempo).toHaveValue('192')
  await page.reload()
  await expect(tempo).toHaveValue('192')
  expect(await visiblePeaks()).toEqual(before)
})
