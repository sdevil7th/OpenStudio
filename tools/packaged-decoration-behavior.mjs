// Evaluated inside the packaged browser after profiling. Compare against the
// preceding independent Rect artwork; do not substitute a geometry-only check.
export function checkDecorationRaster(kind) {
  const K=window.Konva, source=K.stages.flatMap(s=>s.find('.timeline-clip-decoration')).find(s=>s.getAttr('kind')===kind);
  if(!source || source.listening())return false;
  const host=document.createElement('div');host.style.cssText='position:fixed;left:-10000px;top:0';document.body.append(host);
  const stage=new K.Stage({container:host,width:130,height:120}),layer=new K.Layer();stage.add(layer);
  try{
    for(const width of [12,18,90.5])for(const height of [10,90])for(const opacity of [.5,1])
      for(const selected of [false,true])for(const muted of [false,true]) {
      const color='#4361ee',baseOpacity=muted?.12:.18,highlight=!muted;
      let group=new K.Group({x:.25,y:.5,opacity});layer.add(group);
      group.add(source.clone({x:0,y:0,width,height,color,baseOpacity,highlight,selected,muted}));layer.draw();
      const c=layer.getCanvas(),actual=c.getContext().getImageData(0,0,c.width,c.height).data;layer.destroyChildren();
      group=new K.Group({x:.25,y:.5,opacity});layer.add(group);
      const rect=attrs=>group.add(new K.Rect({...attrs,listening:false,perfectDrawEnabled:false}));
      if(kind==='audio-background') {
        rect({x:0,y:0,width,height,fill:color,opacity:baseOpacity,cornerRadius:4});
        if(highlight)rect({x:0,y:0,width,height:Math.min(12,height/3),fill:'#ffffff',opacity:.04,cornerRadius:[4,4,0,0]});
      }else{
        rect({x:0,y:0,width,height,stroke:selected?'#d9f4ff':muted?'#666':'rgba(255,255,255,0.68)',strokeWidth:selected?1.5:.75,cornerRadius:3});
        if(width>=18)for(const x of [0,width-4])rect({x,y:2,width:4,height:height-4,fill:selected?'#d9f4ff':'rgba(255,255,255,0.42)',cornerRadius:2,opacity:muted?.35:.85});
      }
      layer.draw();const expected=c.getContext().getImageData(0,0,c.width,c.height).data;
      if(!actual.some(v=>v)||!actual.every((v,i)=>v===expected[i]))return false;
      layer.destroyChildren();
    }
    return true;
  }finally{stage.destroy();host.remove();}
}

export async function checkIdleLauncher(page) {
  await page.waitForFunction(()=>window.__packagedScroll.store.getState().launcherRuntime.ready);
  return page.evaluate(async()=>{
    const q=window.__packagedScroll,original=q.bridge.getClipLauncherState;
    let polls=0,publications=0;
    q.bridge.getClipLauncherState=async(...args)=>{polls++;return original.apply(q.bridge,args);};
    const stop=q.store.subscribe((state,previous)=>{if(state.launcherRuntime!==previous.launcherRuntime)publications++;});
    try{await new Promise(r=>setTimeout(r,650));return {polls,publications,pass:polls>=4&&publications===0};}
    finally{stop();q.bridge.getClipLauncherState=original;}
  });
}
