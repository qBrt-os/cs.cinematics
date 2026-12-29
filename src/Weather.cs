#:property TargetFramework=net10.0
#:package ValveResourceFormat@20.1.7467
using System.Text;
using ValveResourceFormat;
using ValveResourceFormat.ResourceTypes;
using ValveKeyValue;
using SteamDatabase.ValvePak;

var (root, map, destination, surface, weather) = (args[0], args[1], args[2], args[3], args[4]);
if (!int.TryParse(args[5], out var percent) || percent is < 0 or > 200)
    throw new InvalidDataException("Weather intensity must be between 0 and 200 percent.");
if (!int.TryParse(args[6], out var distance) || distance is < 175 or > 1000)
    throw new InvalidDataException("Weather distance must be between 175 and 1000 units.");
var effect = weather switch
{
    "rain" => "rain_volume",
    "snow" => "snow",
    "off" => null,
    _ => throw new InvalidDataException("Unknown weather effect.")
};
var alias = Path.GetFileNameWithoutExtension(destination);
var world = $"maps/{map}/";
var copy = $"maps/{alias}/";
var particles = new List<string>();
using var source = new Package();
source.Read(Path.Combine(root, "maps", map + ".vpk"));
using var game = new Package();
game.Read(Path.Combine(root, "pak01_dir.vpk"));
using var output = new Package();

byte[] ReadGame(string name)
{
    game.ReadEntry(game.FindEntry(name) ?? throw new InvalidDataException("Missing " + name), out var data);
    return data;
}

byte[] Serialize(Resource resource)
{
    using var stream = new MemoryStream();
    resource.Serialize(stream);
    return stream.ToArray();
}

void AddWeather(string name, int radiusUnits, double coverage)
{
    using var fx = new Resource { FileName = $"{effect}.vpcf_c" };
    fx.Read(new MemoryStream(ReadGame($"particles/rain_fx/{effect}.vpcf_c")));
    var definition = ((ParticleSystem)fx.DataBlock!).Data;
    var rate = definition["m_Emitters"][0]["m_flEmitRate"];
    var perSecond = rate["m_flLiteralValue"].ToDouble() * percent / 100 * coverage;
    rate["m_flLiteralValue"] = perSecond;
    // Leave room for a full lifetime of particles even above the stock emission rate.
    var lifetime = weather == "rain" ? 0.65 : 4.0;
    definition["m_nMaxParticles"] = (int)Math.Ceiling(perSecond * lifetime) + 64;
    // Supply the control points normally provided by a map's precipitation volume.
    var operators = KVObject.Array();
    foreach (int point in new[] { 0, 1 })
    {
        var op = KVObject.Collection();
        op["_class"] = "C_OP_SetControlPointToPlayer";
        op["m_nCP1"] = point;
        op["m_bOrientToEyes"] = false;
        operators.Add(op);
    }
    definition["m_PreEmissionOperators"] = operators;
    definition.Remove("m_nAllowRenderControlPoint");
    // A demo seek can move the camera far enough to cull the whole emitter in one frame.
    definition["m_Operators"] = KVObject.Array(definition["m_Operators"].Select(k => k.Value)
        .Where(op => op["_class"].ToString() != "C_OP_DistanceCull"));
    var initializers = definition["m_Initializers"].Select(k => k.Value)
        .Where(k => k["_class"].ToString() is not ("C_INIT_RtEnvCull" or "C_INIT_ColorLitPerParticle")).ToList();
    var spawn = initializers.Single(k => k["_class"].ToString() == "C_INIT_CreateWithinSphereTransform");
    // Widen the spawn volume horizontally while keeping flakes and drops near eye level.
    spawn["m_vecDistanceBias"] = Vector(1, 1, 140.0 / radiusUnits);
    var boost = Math.Max(0, percent - 100) / 100.0;
    if (weather == "rain")
    {
        // The stock long streaks become nearly invisible when averaged across frames.
        definition["m_Renderers"][0]["m_flAlphaScale"]["m_flLiteralValue"] = 0.18 + 0.17 * boost;
        spawn["m_fRadiusMax"]["m_flLiteralValue"] = (double)radiusUnits;
        var height = KVObject.Collection();
        height["_class"] = "C_INIT_PositionOffset";
        height["m_OffsetMin"] = Vector(0, 0, 60);
        height["m_OffsetMax"] = Vector(0, 0, 120);
        initializers.Add(height);
        var life = initializers.Single(k => k.ContainsKey("m_nOutputField") && k["m_nOutputField"].ToString() == "1");
        life["m_InputValue"]["m_flLiteralValue"] = lifetime;
    }
    else
    {
        // Keep stock flake sizes through 100%, then enlarge them for heavier snow.
        var radius = initializers.Single(k => k["_class"].ToString() == "C_INIT_InitFloat" && !k.ContainsKey("m_nOutputField"));
        foreach (var key in new[] { "m_flRandomMin", "m_flRandomMax" })
            radius["m_InputValue"][key] = radius["m_InputValue"][key].ToDouble() * (1 + boost);
        spawn["m_fRadiusMax"] = (double)radiusUnits;
        spawn["m_vecDistanceBiasAbs"] = Vector(0, 0, 0);
        var offset = initializers.Single(k => k["_class"].ToString() == "C_INIT_PositionOffset");
        offset["m_OffsetMin"] = Vector(0, 0, 60);
        offset["m_OffsetMax"] = Vector(0, 0, 120);
        spawn["m_LocalCoordinateSystemSpeedMax"] = Vector(0, 0, -85);
    }
    definition["m_Renderers"][0]["m_flMaxSize"] = weather == "rain" ? 0.04 : 0.06;
    definition["m_Initializers"] = KVObject.Array(initializers);
    definition["m_BoundingBoxMin"] = Vector(-5000, -5000, -5000);
    definition["m_BoundingBoxMax"] = Vector(5000, 5000, 5000);
    var particle = $"particles/{name}.vpcf";
    particles.Add(particle);
    output.AddFile(particle + "_c", Serialize(fx));
}

KVObject Vector(double x, double y, double z) => KVObject.Array(new KVObject[] { x, y, z });

byte[] ChangeEntities(byte[] data)
{
    using var resource = new Resource { FileName = "default_ents.vents_c" };
    resource.Read(new MemoryStream(data));
    var entities = ((EntityLump)resource.DataBlock!).Data["m_entityKeyValues"];
    var info = entities.Select(k => k.Value["keyValues3Data"]["values"])
        .SingleOrDefault(v => v["classname"].ToString() == "info_map_parameters")
        ?? throw new InvalidDataException("Map has no weather parameters.");
    info["frostenabled"] = surface == "frost";
    info["raintracetoskyenabled"] = surface == "wet";
    if (surface == "wet")
    {
        info["envrainstrength"] = 1.0;
        info["envwetnesscoverage"] = 1.0;
        info["envwetnessdryingamount"] = 0.0;
    }
    return Serialize(resource);
}

// CS2 resolves world resources, including the collision model, under the loaded map name.
string[] worldResources = ["world.vrman", "world.vwrld", "world_visibility.vvis", "world_physics.vrman", "world_physics.vmdl"];
var compiled = worldResources.ToDictionary(path => world + path + "_c", path => path + "_c");

// VRF reads but cannot write these manifests. Rebuild their single relative string table.
byte[] Manifest(byte[] data, string file)
{
    using var resource = new Resource { FileName = file };
    resource.Read(new MemoryStream(data));
    var block = (ResourceManifest)resource.DataBlock!;
    if (resource.Blocks.Last() != block || block.Offset + block.Size != data.Length ||
        BitConverter.ToUInt32(data, 8) != 8 || block.Resources.Count != 1)
        throw new InvalidDataException("Unsupported world manifest.");
    var entries = block.Resources.Single().Select(s => worldResources.Any(path => s == world + path)
        ? copy + s[world.Length..] : s).ToList();
    if (file == "world.vrman_c") entries.AddRange(particles);
    using var stream = new MemoryStream();
    using var writer = new BinaryWriter(stream);
    writer.Write(data, 0, (int)block.Offset);
    writer.Write(8);
    writer.Write(1);
    writer.Write(8);
    writer.Write(entries.Count);
    int offset = entries.Count * 4;
    foreach (var name in entries)
    {
        writer.Write(offset);
        offset += Encoding.UTF8.GetByteCount(name) + 1 - 4;
    }
    foreach (var name in entries) writer.Write(Encoding.UTF8.GetBytes(name + "\0"));
    stream.Position = 0;
    writer.Write((int)stream.Length);
    stream.Position = 16 + 12 * (resource.Blocks.Count - 1) + 8;
    writer.Write((int)(stream.Length - block.Offset));
    return stream.ToArray();
}

if (effect != null)
{
    // Keep nearby precipitation when widening coverage. Scale the extra cost linearly.
    AddWeather(alias, 175, 1);
    if (distance > 175) AddWeather(alias + "_far", distance, (distance - 175) / 450.0);
}
foreach (var entry in source.Entries!.SelectMany(p => p.Value))
{
    string name = entry.GetFullPath();
    source.ReadEntry(entry, out var data);
    if (surface != "default" && name == world + "entities/default_ents.vents_c") data = ChangeEntities(data);
    if (compiled.TryGetValue(name, out var file))
        output.AddFile(copy + file, entry.TypeName == "vrman_c" ? Manifest(data, file) : data);
    output.AddFile(name.Replace($"maps/{map}.", $"maps/{alias}."), data);
}
foreach (string file in compiled.Keys.Append(world + "entities/default_ents.vents_c"))
    if (source.FindEntry(file) == null) throw new InvalidDataException("Missing " + file);
foreach (string suffix in new[] { "", "_lower", "_higher" })
{
    string radar = $"panorama/images/overheadmaps/{map}{suffix}_radar_psd.vtex_c";
    if (game.FindEntry(radar) != null) output.AddFile(radar.Replace(map, alias), ReadGame(radar));
}
string overview = $"resource/overviews/{map}.txt";
if (game.FindEntry(overview) != null)
    output.AddFile(overview.Replace(map, alias), Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(ReadGame(overview)).Replace(map, alias)));
using var fileStream = File.Open(destination, FileMode.CreateNew);
output.Write(fileStream);
