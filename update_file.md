rework the analysis modes. and the forntend and how the app works. 

the base idea of the app is an application which you can use to calcualte positions where you can best see in a or all directions.

main issue currently doesnt work that well, mostly it always is red points, even though i know that form the positon i just selected or the area i just selected on the map i have  a perfection directional or 360 degree view around. so something is wrong.

also some issue with the frontend and the general of the app that i assume that the app itself doesnt know what i realy want from it.

first i currently have two analysis modes in the frontend a point and a area mode. 

point mode:
- here i need rework, currently it always red points.
- i think i need a different idea for this mode. here when you select a point you stand at this position, the red/yellow/green dots should show in this mode if something blocks here. eg you have a tree in the middle of the you view, than the cone should some some red dots in the middle, cause of the blocking tree, but left and right of the tree there is a field with grass, so no obsticals. here it should be green, or yellow depening, mostly green. so in point mode you can perfectly check what blocks, where are obsticals. eg in this mode you can check if you stand in the middle of the street you can see 1 km down the street, and left and right the building are red, but perfectly in the middle of the street its green.
- similar for the directional, but here for 360 view. 
- the radius states here how far i want to look eg i want to look 10km far, than it checks if there is somehting. if eg a tree is 5km from me away than the dots to this tree are green, and everything behind the tree in a small cone is red cause the tree blocks the view for the rest of the 5km
- also the horizon check has to be rework, eg to show parts of the border, like a arc (small circle part) at the edge of the circle/cone to indicate that the horizon check failed/succeded, also in red/yellow/green. eg if mountains there are its blocked (red)


area mode:
- this is more gerenal, in this mode you want to find good places where everything is free.
- here you can create a polygon area, in which dots are.
- for each dot you run a check list, similar like for the point mode. like what if you would stand on this position how is your direcitonal/panorama view. if its free, its green. if its partly obstracted eg 30% blocked but the rest visble its yellow. if its mostly blocked, eg in a city or forest around its red. the dots takes the average of the stuff around. 
- so in this mode you can find positions that are good, which you afterwards can check in points mode to check how good they realy are.
- also update in area mode it also has to show the blue circle/cone centered on the polygon to show the paramters live. currently nothing is dispalyed.


here analyse my frontend and backend implementation. ask me questions about this how to implement this. create a detaild plan to update my codebase



----




perfect that worked.

fix small stuff:

in point mode:
- update the horizon line to be thicker
- the spacing between the dots is only on longitude but latitude the spacing is always the same. here the 50 meters need to be inbetween long und lat. so currently the dots are to close on the latiude lines
- 