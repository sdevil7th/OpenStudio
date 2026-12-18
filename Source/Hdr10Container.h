#pragma once

// Read the selected MP4/MOV video sample entry. FFprobe's effective stream
// colorimetry can also come from HEVC VUI, masking a missing container colr.
namespace Hdr10Container {
struct Atom { juce::int64 payload=0,end=0; std::string type; };

inline bool next(juce::FileInputStream& input,juce::int64 limit,Atom& atom) {
    const auto begin=input.getPosition();
    if (begin>limit-8) return false;
    juce::int64 size=static_cast<juce::uint32>(input.readIntBigEndian());
    char tag[4];
    if (input.read(tag,4)!=4) return false;
    if (size==1) {
        if (begin>limit-16) return false;
        size=input.readInt64BigEndian();
    } else if (size==0) size=limit-begin;
    if (size<input.getPosition()-begin || size>limit-begin) return false;
    atom={input.getPosition(),begin+size,std::string(tag,4)};
    return true;
}

inline bool child(juce::FileInputStream& input,const Atom& parent,const char* type,Atom& found) {
    input.setPosition(parent.payload);
    for (unsigned count=0;count<65536 && next(input,parent.end,found);++count) {
        if (found.type==type) return true;
        input.setPosition(found.end);
    }
    return false;
}

inline bool hasLimitedBt2020Pq(const juce::File& file,juce::uint32 trackId) {
    juce::FileInputStream input(file);
    Atom moov;
    if (!input.openedOk() || !trackId || !child(input,{0,input.getTotalLength(),{}},"moov",moov)) return false;
    input.setPosition(moov.payload);
    Atom track;
    for (unsigned count=0;count<1024 && next(input,moov.end,track);++count) {
        Atom header;
        if (track.type=="trak" && child(input,track,"tkhd",header) && header.end-header.payload>=16) {
            const int version=input.readByte();
            const auto idPosition=header.payload+(version==0?12:20);
            if ((version==0 || version==1) && idPosition<=header.end-4 && input.setPosition(idPosition)
                && static_cast<juce::uint32>(input.readIntBigEndian())==trackId) {
                Atom current=track, descendant;
                for (const auto* name:{"mdia","minf","stbl","stsd"}) {
                    if (!child(input,current,name,descendant)) return false;
                    current=descendant;
                }
                if (current.end-current.payload<8 || !input.setPosition(current.payload+4) || input.readIntBigEndian()!=1) return false;
                Atom entry,color;
                if (!next(input,current.end,entry) || (entry.type!="hvc1" && entry.type!="hev1") || entry.end-entry.payload<78) return false;
                entry.payload+=78;
                if (!child(input,entry,"colr",color) || color.end-color.payload<10) return false;
                char kind[4]; if (input.read(kind,4)!=4) return false;
                const auto type=std::string(kind,4);
                return (type=="nclx" || type=="nclc") && input.readShortBigEndian()==9 && input.readShortBigEndian()==16
                    && input.readShortBigEndian()==9 && (type=="nclc" || (color.end-color.payload>=11 && (input.readByte()&128)==0));
            }
        }
        input.setPosition(track.end);
    }
    return false;
}
}
