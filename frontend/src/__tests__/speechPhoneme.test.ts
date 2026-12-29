import {it,expect} from "vitest";
import {prepareSpeech,parseSpeechScript,parseStockWordCues,stockWordTokens} from "../utils/speechPreparation";
const override={word:"lead",ipa:"lɛd"};
it("keeps an English IPA instruction distinct from the saved text and preserves it on recall",()=>{
 const script=prepareSpeech("The lead pipe.","en-US","windows-local",undefined,"moderate",100,override)!;
 expect(script.spokenText).toBe("The lead pipe.");expect(script.phoneme).toEqual(override);
 expect(parseSpeechScript(JSON.parse(JSON.stringify(script)),"The lead pipe.","windows-local")).toEqual(script);
 for(const [text,language,provider,p] of [
  ["lead lead","en-US","windows-local",override],["leading","en-US","windows-local",override],
  ["lead","en-GB","windows-local",override],["lead","en-US","qwen3-local",override],
  ["lead","en-US","windows-local",{word:"lead",ipa:"<break/>"}],
 ] as const) expect(()=>prepareSpeech(text,language,provider,undefined,"none",0,p)).toThrow();
});

it("targets repeated words by occurrence after dictionary substitution and preserves controls on recall",()=>{
 const first={word:"lead",occurrence:1,ipa:"liːd"}, second={word:"lead",occurrence:2,ipa:"lɛd",pauseAfterMs:600};
 const script=prepareSpeech("lead PIPE pipe.","en-US","windows-local",{version:1,dictionary:[{language:"en",from:"PIPE",to:"lead"}]},"none",0,undefined,[second,first])!;
 expect(script).toMatchObject({version:2,spokenText:"lead lead pipe.",wordCues:[first,second]});
 expect(parseSpeechScript(JSON.parse(JSON.stringify(script)),"lead PIPE pipe.","windows-local")).toEqual(script);
 for(const extra of [{version:1},{phoneme:override},{wordCues:[]},{wordCues:[first,first]},{wordCues:[{...second,occurrence:3}]},
   {wordCues:[{...second,pauseAfterMs:2001}]},{wordCues:[{...second,ipa:"<break/>"}]},{wordCues:[{...second,emotion:"sad"}]},{wordCues:[{word:"lead",occurrence:1}]}]){
   expect(()=>parseSpeechScript({...script,...extra},"lead PIPE pipe.","windows-local")).toThrow();
 }
 expect(()=>parseSpeechScript(script,"lead PIPE pipe.","qwen3-local")).toThrow();
 expect(()=>prepareSpeech("lead","en-GB","windows-local",undefined,"none",0,undefined,[first])).toThrow();
 expect(stockWordTokens("I can’t co-op with café B2. I can!")).toEqual([
   {word:"I",occurrence:1},{word:"with",occurrence:1},{word:"I",occurrence:2},{word:"can",occurrence:1}
 ]);
 const nine=Array.from({length:9},(_,i)=>({word:"the",occurrence:i+1,pauseAfterMs:1}));
 expect(()=>parseStockWordCues(nine,Array(9).fill("the").join(" "))).toThrow();
});
